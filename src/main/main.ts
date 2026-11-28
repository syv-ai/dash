import { app, BrowserWindow } from 'electron';
import * as path from 'path';
import * as os from 'os';
import { installGlobalErrorHandlers } from '@main/services/telemetry';
import { detectClaudeCli } from '@main/services/claude';

// ── Stderr EPIPE Guard ───────────────────────────────────────
process.stderr.on('error', (err) => {
  if ((err as NodeJS.ErrnoException).code === 'EPIPE') return;
  throw err;
});

// ── Global Error Handlers ────────────────────────────────────
// Last-resort uncaughtException / unhandledRejection handlers: log + report to
// telemetry, then keep running. Installed before anything else so startup
// errors are caught too (telemetry.capture no-ops until initialize() runs).
installGlobalErrorHandlers();

// ── PATH Fix ──────────────────────────────────────────────────
function fixPath(): void {
  const currentPath = process.env.PATH || '';
  const additions: string[] = [];

  if (process.platform === 'darwin') {
    const home = os.homedir();
    additions.push(
      path.join(home, '.local/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    );
    // Try to get login shell PATH
    try {
      const { execSync } = require('child_process');
      const shellPath = execSync('zsh -ilc "echo $PATH"', {
        encoding: 'utf-8',
        timeout: 3000,
      }).trim();
      if (shellPath) {
        additions.push(...shellPath.split(':'));
      }
    } catch {
      // Ignore — best effort
    }
  } else if (process.platform === 'linux') {
    const home = os.homedir();
    additions.push(
      path.join(home, '.nvm/versions/node/*/bin'),
      path.join(home, '.npm-global/bin'),
      path.join(home, '.local/bin'),
      '/usr/local/bin',
    );
  } else if (process.platform === 'win32') {
    // Common Node/npm install locations on Windows including nvm4w
    const home = os.homedir();
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    additions.push(
      path.join(appData, 'npm'),
      path.join(localAppData, 'Programs', 'nodejs'),
      'C:\\Program Files\\nodejs',
      'C:\\Program Files\\Git\\bin',
      'C:\\Program Files\\Git\\usr\\bin',
    );
    // Version managers set env vars pointing to the active Node.js directory
    if (process.env.NVM_SYMLINK) additions.push(process.env.NVM_SYMLINK);
    if (process.env.NVM_HOME) additions.push(process.env.NVM_HOME);
    if (process.env.FNM_DIR) additions.push(path.join(process.env.FNM_DIR, 'aliases', 'default'));
    if (process.env.VOLTA_HOME) additions.push(path.join(process.env.VOLTA_HOME, 'bin'));
  }

  const pathSep = process.platform === 'win32' ? ';' : ':';
  const pathSet = new Set(currentPath.split(pathSep));
  for (const p of additions) {
    pathSet.add(p);
  }
  process.env.PATH = [...pathSet].join(pathSep);
}

fixPath();

// ── Single Instance Lock ──────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

// ── App Ready ─────────────────────────────────────────────────
let mainWindow: BrowserWindow | null = null;

void app.whenReady().then(async () => {
  // Initialize telemetry (before anything else, never throws)
  const { TelemetryService } = await import('@main/services/telemetry');
  TelemetryService.initialize();

  // Claude Code contract drift (claudeContract/): the local log, ready before
  // the first hook or listing arrives.
  const { installDriftReporter } = await import('./claudeContract');
  installDriftReporter({
    dir: app.getPath('userData'),
    send: (report) => TelemetryService.captureDrift(report),
  });

  // Initialize database. Its project watches are wired first, so no project
  // change misses them; each does nothing until its own start below.
  const { DatabaseService, setProjectWatchPort } = await import('@main/db');
  const { syncMemoryWatches } = await import('@main/services/memory');
  const { hasGit, syncGitPresenceWatches } = await import('@main/services/git');
  setProjectWatchPort({
    syncMemoryWatches: (projects) => void syncMemoryWatches(projects),
    syncGitPresenceWatches,
  });
  DatabaseService.initialize({ hasGit });

  // Start hook server (must be ready before any PTY spawns). Hooks are keyed
  // by task id and fire for a task's session whether or not an attach client
  // is open, so a task with a recorded supervisor job is always accepted.
  const { hookServer } = await import('@main/services/claude');
  const { hasPty, setSessionAccess, noteHookSession, setTaskInbox } =
    await import('@main/services/session');
  const { activityMonitor: activity } = await import('@main/services/session');
  const { limitNotice, logLimitEvent, usageLimitService } = await import('@main/services/usage');
  // Before start: the first hook already reports to session and usage.
  hookServer.connect({
    activity,
    setTaskInbox,
    noteHookSession,
    usage: {
      noteLimitOver: () => usageLimitService.noteLimitOver(),
      noteRateLimited: (ptyId, text) => usageLimitService.noteRateLimited(ptyId, text),
      limitNotice,
      logLimitEvent,
    },
  });
  hookServer.setPtyValidator((id) => {
    if (hasPty(id) || activity.has(id)) return true;
    const task = DatabaseService.getTask(id);
    if (!task?.jobId || DatabaseService.isTaskShelved(task)) return false;
    activity.ensure(id);
    return true;
  });
  await hookServer.start();

  // Archiving and deleting a task reach lsp and the wizard host through
  // TaskService's port; wired before its callers (control, IPC) start.
  const { setTaskLifecyclePort } = await import('@main/services/tasks');
  const { languageServers } = await import('./lsp');
  const { getTuiHost } = await import('./wizard');
  setTaskLifecyclePort({
    disposeLanguageServers: (worktreePath) => languageServers.disposeWorktree(worktreePath),
    cancelWizards: (taskId) => getTuiHost().cancelForTask(taskId),
  });

  // Control API for agents (dashctl). Never blocks boot: without it, task
  // sessions start with no Dash access (ptyManager's default port). Wired
  // before any task session starts (IPC and the control API both start them).
  try {
    const control = await import('./control');
    setSessionAccess(control.sessionAccessPort);
    await control.startControl();
  } catch (err) {
    console.error('[main] Control API failed to start:', err);
  }

  // Register IPC handlers
  const { registerAllIpc } = await import('./ipc');
  // Lazy, as the control API may have failed to load above.
  registerAllIpc({
    control: {
      setOrchestratorAccess: async (enabled) =>
        (await import('./control')).setOrchestratorAccess(enabled),
      controlInfo: async () => (await import('./control')).controlInfo(),
    },
  });

  // Watch every project's Claude memory for the project rows' "new memories" badge.
  const { startMemoryBadges } = await import('@main/services/memory');
  void startMemoryBadges();
  // Follow each project's folder gaining or losing git while Dash runs.
  const { startProjectGitWatches } = await import('@main/services/projects');
  startProjectGitWatches();

  // The app menu, with Dash's zoom items.
  const { installAppMenu } = await import('./zoom');
  installAppMenu();

  // Create main window
  const { createWindow } = await import('./window');
  mainWindow = createWindow();

  // Token stats: bind sender and kick off backfill asynchronously.
  const { tokenStatsService } = await import('@main/services/claude');
  tokenStatsService.setSender(mainWindow.webContents);
  void tokenStatsService.backfillPending();

  // Kill PTYs owned by this window on close (CMD+W on macOS)
  mainWindow.on('close', () => {
    void import('@main/services/session').then(({ killByOwner }) => {
      killByOwner(mainWindow!.webContents);
    });
  });

  // A reload or a crash drops the page that started the agent panes' attach
  // clients, and the next page never re-adopts them (shells it does). Release
  // them at the commit of the next page, before its scripts run; `did-navigate`
  // is main-frame only and skips navigations `will-frame-navigate` refused.
  const { releasePageClients } = await import('@main/services/session');
  const page = mainWindow.webContents;
  page.on('did-navigate', () => releasePageClients(page));
  page.on('render-process-gone', () => releasePageClients(page));

  // Start activity monitor — must happen after window creation
  const { activityMonitor, activityEvents } = await import('@main/services/session');
  activityMonitor.start(mainWindow.webContents);
  // Turns, waits and failed turns as analytics, and the sessions working at
  // once for the daily usage snapshot (docs/telemetry.md).
  const { trackActivity, sessionCounts } = await import('@main/services/session');
  const { hookEvents } = await import('@main/services/claude');
  const { taskEvents } = await import('@main/services/tasks');
  trackActivity(
    { activity: activityEvents, hooks: hookEvents, tasks: taskEvents },
    (event, props) => TelemetryService.capture(event, props),
  );
  activityEvents.on('change', (all) => TelemetryService.noteSessions(sessionCounts(all)));
  TelemetryService.setUsageSource({
    counts: () => {
      const open = DatabaseService.getProjects().filter((p) => !p.archivedAt);
      const openTasks = open.reduce(
        (n, p) => n + DatabaseService.getTasks(p.id).filter((t) => !t.archivedAt).length,
        0,
      );
      return { projects: open.length, openTasks };
    },
    isForeground: () => BrowserWindow.getFocusedWindow() !== null,
  });

  // Supervisor reconcile loop: `claude agents --json` is the truth for task
  // sessions Dash was not around to see (restart, idle stop, sleep).
  const { supervisorService } = await import('@main/services/session');
  supervisorService.setSender(mainWindow.webContents);
  supervisorService.startPolling();

  // Live sessions on an older Claude Code than the installed one.
  const { claudeUpdateService } = await import('@main/services/claude/update');
  claudeUpdateService.start(mainWindow.webContents);

  // Remote control service needs a sender for state change events
  const { remoteControlService } = await import('@main/services/session');
  remoteControlService.setSender(mainWindow.webContents);

  // Start context usage service — broadcasts status line data to renderer
  const { contextUsageService } = await import('@main/services/claude');
  contextUsageService.setSender(mainWindow.webContents);

  // Initialize auto-updater (production only, disabled on Windows custom builds)
  if (!process.argv.includes('--dev') && process.platform !== 'win32') {
    const { AutoUpdateService } = await import('@main/services/appUpdate');
    AutoUpdateService.initialize(mainWindow);
  }

  // TUI feature IPC needs the main window for feature broadcasts (e.g.
  // ports:restart-task); register here (not in registerAllIpc) since that
  // path doesn't have a window yet.
  const { registerWizardIpc, cleanupWizardsAtBoot } = await import('./ipc');
  const { registerPortsWizard, migrateLegacyPortsDismissals } = await import('./wizard');
  registerPortsWizard();
  migrateLegacyPortsDismissals();
  cleanupWizardsAtBoot();
  registerWizardIpc({ getMainWindow: () => mainWindow });
  const { registerServicesIpc } = await import('./ipc');
  registerServicesIpc();

  // Crash resilience: persist terminal mirrors every 60s (quit and kill
  // paths persist too — this only bounds what a hard crash can lose).
  setInterval(() => {
    void import('@main/services/session').then(({ persistAllMirrors }) => {
      persistAllMirrors();
    });
  }, 60_000);

  // Remove what RTK left; rewrite live sessions' hooks so its hook goes too.
  try {
    const { removeLegacyRtk } = await import('@main/services/legacy');
    if (removeLegacyRtk()) {
      const { refreshActivePtyHooks } = await import('@main/services/session');
      refreshActivePtyHooks();
    }
  } catch (err) {
    console.error('[removeLegacyRtk]', err);
  }

  // Remove the worktree pool's leftovers from before 0.17 (background, non-blocking)
  setTimeout(() => {
    void (async () => {
      try {
        const { removeLegacyReserves } = await import('@main/services/legacy');
        await removeLegacyReserves(DatabaseService.getProjects().map((p) => p.path));
      } catch {
        // Best effort
      }
    })();
  }, 2000);

  // Detect Claude CLI (cache for settings UI)
  void detectClaudeCli();
});

// ── App Lifecycle ─────────────────────────────────────────────
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  void (async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const { createWindow } = await import('./window');
      mainWindow = createWindow();
      const { activityMonitor } = await import('@main/services/session');
      activityMonitor.start(mainWindow.webContents);
      const { supervisorService } = await import('@main/services/session');
      supervisorService.setSender(mainWindow.webContents);
      const { remoteControlService } = await import('@main/services/session');
      remoteControlService.setSender(mainWindow.webContents);
      const { contextUsageService } = await import('@main/services/claude');
      contextUsageService.setSender(mainWindow.webContents);
      const { tokenStatsService } = await import('@main/services/claude');
      tokenStatsService.setSender(mainWindow.webContents);

      // Update auto-updater window reference
      if (!process.argv.includes('--dev')) {
        const { AutoUpdateService } = await import('@main/services/appUpdate');
        AutoUpdateService.setWindow(mainWindow);
      }
    }
  })();
});

// Set once cleanup has finished so the re-issued quit passes straight through.
let quitCleanupComplete = false;

app.on('before-quit', (event) => {
  // Second pass (after cleanup re-issues app.quit()): let the quit proceed.
  if (quitCleanupComplete) return;
  // Hold the quit so the attach clients and shells can exit gracefully (and,
  // with stopSessionsOnQuit, the supervisor gets its `claude stop` calls).
  event.preventDefault();

  // Hard safety net: never let a hung cleanup wedge the quit. app.exit bypasses
  // before-quit entirely and force-terminates.
  const forceExit = setTimeout(() => app.exit(0), 8000);

  void (async () => {
    // Terminal persistence happens main-side: killAll() below serializes every
    // PTY's TerminalMirror to the snapshot files before killing — the renderer
    // is no longer involved (no app:beforeQuit round-trip needed).

    // Stop auto-updater
    try {
      const { AutoUpdateService } = await import('@main/services/appUpdate');
      AutoUpdateService.cleanup();
    } catch {
      // Best effort
    }

    // Clean up hook settings from all settings.local.json files before stopping server
    try {
      const { cleanupHookSettings } = await import('@main/services/claude');
      cleanupHookSettings();
    } catch {
      // Best effort
    }

    // Stop hook server
    try {
      const { hookServer } = await import('@main/services/claude');
      hookServer.stop();
    } catch {
      // Best effort
    }

    // Stop the control API (removes its port file)
    try {
      const { stopControl } = await import('./control');
      await stopControl();
    } catch {
      // Best effort
    }

    // Stop the supervisor reconcile loop before the PTYs go.
    try {
      const { supervisorService } = await import('@main/services/session');
      supervisorService.stopPolling();
      const { systemHealthService } = await import('@main/services/health');
      systemHealthService.stop();
    } catch {
      // Best effort
    }

    // Kill all PTYs (also stops activity monitor). Task sessions keep running
    // under the supervisor; only the attach clients and shells exit here.
    try {
      const { killAll } = await import('@main/services/session');
      await killAll();
    } catch {
      // Best effort
    }

    // Language servers: shutdown handshake, SIGKILL after their budget.
    try {
      const { languageServers } = await import('./lsp');
      await languageServers.shutdownAll();
    } catch {
      // Best effort
    }

    // Stop context usage service (clears debounce timer)
    try {
      const { contextUsageService } = await import('@main/services/claude');
      contextUsageService.stop();
    } catch {
      // Best effort
    }

    // Stop all file watchers
    try {
      const { stopAll } = await import('@main/services/git');
      stopAll();
    } catch {
      // Best effort
    }

    // Stop all ports.json watchers
    try {
      const { stopAll: stopPortsConfigWatchers } = await import('@main/services/ports');
      stopPortsConfigWatchers();
    } catch {
      // Best effort
    }

    // Stop the git presence watchers
    try {
      const { stopGitPresenceWatches } = await import('@main/services/git');
      stopGitPresenceWatches();
    } catch {
      // Best effort
    }

    // Stop the memory-badge watchers
    try {
      const { stopAllMemoryWatches } = await import('@main/services/memory');
      stopAllMemoryWatches();
    } catch {
      // Best effort
    }

    // Stop the Agent tab's scratchpad watchers
    try {
      const { stopScratchpadWatches } = await import('@main/services/claude');
      stopScratchpadWatches();
    } catch {
      // Best effort
    }

    // Stop the all-files tree's watchers
    try {
      const { stopWorkingTreeWatches } = await import('@main/services/git');
      stopWorkingTreeWatches();
    } catch {
      // Best effort
    }

    // Write the drift log
    try {
      const { flushDriftLog } = await import('./claudeContract');
      flushDriftLog();
    } catch {
      // Best effort
    }

    // Flush telemetry
    try {
      const { TelemetryService } = await import('@main/services/telemetry');
      await TelemetryService.shutdown();
    } catch {
      // Best effort
    }

    // Cleanup done — cancel the safety net and let the re-issued quit through.
    clearTimeout(forceExit);
    quitCleanupComplete = true;
    app.quit();
  })();
});
