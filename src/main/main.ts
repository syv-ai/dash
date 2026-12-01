import { app, BrowserWindow } from 'electron';
import { realData } from '@main/utils/realData';

// The single-instance lock is taken in entry.ts, before this loads.

let mainWindow: BrowserWindow | null = null;

/** Main's one door from a link to the OS (D167): IPC's and every window's. */
const links = app.whenReady().then(async () => {
  const { createLinkOpener } = await import('./utils/linkOpener');
  const { linkOpenerDeps } = await import('./linkOpenerDeps');
  const { DatabaseService } = await import('@main/db');
  return createLinkOpener(linkOpenerDeps({ getTask: (taskId) => DatabaseService.getTask(taskId) }));
});

const booted = app.whenReady().then(async () => {
  const { TelemetryService } = await import('@main/services/telemetry');
  TelemetryService.initialize();

  // Claude Code contract drift (claudeContract/): the local log, ready before
  // the first hook or listing arrives.
  const { installDriftReporter } = await import('./claudeContract');
  installDriftReporter({
    dir: app.getPath('userData'),
    send: (report) => TelemetryService.captureDrift(report),
  });

  // Initialize database, with the project watches, so no project change
  // misses them; each does nothing until its own start below.
  const { DatabaseService } = await import('@main/db');
  const { syncMemoryWatches } = await import('@main/services/memory');
  const { hasGit, syncGitPresenceWatches } = await import('@main/services/git');
  // On the installed app's data, an older installed Dash must still open the
  // database after this build has run, so a schema change waits for consent.
  DatabaseService.initialize({
    hasGit,
    watches: {
      syncMemoryWatches: (projects) => void syncMemoryWatches(projects),
      syncGitPresenceWatches,
    },
    shared: ({ off: undefined, on: 'refuse', migrate: 'backup' } as const)[realData()],
  });

  // Connections saved before their PAT's storage was recorded, kept again
  // before anything reads one (safeStorage needs the app ready).
  const { ConnectionConfigService } = await import('@main/services/forge');
  ConnectionConfigService.sweepLegacyEntries();
  // Tasks' env values from before they were encrypted (D159), likewise.
  DatabaseService.sealPlainTaskEnvs({ skip: realData() !== 'off' });

  // Start hook server (must be ready before any PTY spawns).
  const { hookServer } = await import('@main/services/claude');
  const { isHookTarget, setSessionAccess, noteHookSession, setTaskInbox } =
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
  hookServer.setPtyValidator(isHookTarget);
  await hookServer.start();

  // Archiving and deleting a task reach lsp and the wizard host through
  // TaskService's port; wired before its callers (control, IPC) start.
  const { setTaskLifecyclePort, taskEvents } = await import('@main/services/tasks');
  const { setTaskListChanged } = await import('@main/services/session');
  setTaskListChanged((projectId) => taskEvents.emitChanged(projectId));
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

  const { registerAllIpc } = await import('./ipc');
  registerAllIpc({
    // Lazy, as the control API may have failed to load above.
    control: {
      setOrchestratorAccess: async (enabled) =>
        (await import('./control')).setOrchestratorAccess(enabled),
      controlInfo: async () => (await import('./control')).controlInfo(),
    },
    links: await links,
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

  const { createWindow } = await import('./window');
  mainWindow = createWindow(await links);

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

  const { remoteControlService } = await import('@main/services/session');
  remoteControlService.setSender(mainWindow.webContents);

  const { contextUsageService } = await import('@main/services/claude');
  contextUsageService.setSender(mainWindow.webContents);

  // Initialize auto-updater (the packaged app only, so never a run on its data
  // under --real-data; disabled on Windows custom builds)
  if (app.isPackaged && !process.argv.includes('--dev') && process.platform !== 'win32') {
    const { AutoUpdateService } = await import('@main/services/appUpdate');
    AutoUpdateService.initialize(mainWindow);
  }

  // Needs the main window for feature broadcasts (ports:restart-task), which
  // registerAllIpc doesn't have yet.
  const { registerWizardIpc, cleanupWizardsAtBoot } = await import('./ipc');
  const { registerPortsWizard } = await import('./wizard');
  registerPortsWizard();
  cleanupWizardsAtBoot();
  registerWizardIpc({ getMainWindow: () => mainWindow });
  const { registerServicesIpc } = await import('./ipc');
  registerServicesIpc();

  // D205: the memory log is a dev tool, never in a packaged build.
  if (!app.isPackaged) (await import('./devMemory')).startDevMemoryLog();

  // Crash resilience: persist terminal mirrors every 60s (quit and kill
  // paths persist too — this only bounds what a hard crash can lose).
  setInterval(() => {
    void import('@main/services/session').then(({ persistAllMirrors }) => {
      persistAllMirrors();
    });
  }, 60_000);

  // Cached for the settings UI.
  void import('@main/services/claude').then(({ detectClaudeCli }) => detectClaudeCli());
});

void booted.catch(async (err: unknown) => {
  // Elsewhere a boot error is the last-resort handler's (boot.ts), which
  // keeps Dash running. On the installed app's data that would leave a
  // windowless run holding its lock and database, so it stops instead.
  if (realData() === 'off') throw err;
  const { MigrationRefusedError } = await import('@main/db');
  console.error(
    err instanceof MigrationRefusedError
      ? `[dash] This build would migrate the installed app's app.db (${err.changes.join(', ')}), which an older installed Dash may fail to open. To migrate it, after a backup beside it: pnpm dev --real-data --migrate`
      : `[dash] Stopped a run on the installed app's data: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
  );
  app.exit(1);
});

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
      mainWindow = createWindow(await links);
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

      if (!process.argv.includes('--dev')) {
        const { AutoUpdateService } = await import('@main/services/appUpdate');
        AutoUpdateService.setWindow(mainWindow);
      }
    }
  })().catch(async (err: unknown) => {
    // Dash stays up, windowless; the Dock icon tries again on the next click.
    console.error('[main] reopening the window failed:', err);
    const { TelemetryService } = await import('@main/services/telemetry');
    TelemetryService.captureException(err, { source: 'activate', severity: 'error' });
  });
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

    try {
      const { stopGitPresenceWatches } = await import('@main/services/git');
      stopGitPresenceWatches();
    } catch {
      // Best effort
    }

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

    try {
      const { stopWorkingTreeWatches } = await import('@main/services/git');
      stopWorkingTreeWatches();
    } catch {
      // Best effort
    }

    try {
      const { flushDriftLog } = await import('./claudeContract');
      flushDriftLog();
    } catch {
      // Best effort
    }

    try {
      const { TelemetryService } = await import('@main/services/telemetry');
      await TelemetryService.shutdown();
    } catch {
      // Best effort
    }

    // Cleanup done — cancel the safety net and let the re-issued quit through.
    clearTimeout(forceExit);
    quitCleanupComplete = true;
    // Not inline: a quick cleanup ends inside Electron's own quit call, which
    // would reset its quitting flag after this nested one, leaving Dash up.
    setImmediate(() => app.quit());
  })();
});
