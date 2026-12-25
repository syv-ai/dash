import { app } from 'electron';
import { bringToFront, isAppFocused, mainWindow } from '@main/utils/appWindow';
import { createLinkOpener } from '@main/utils/linkOpener';
import { realData } from '@main/utils/realData';
import { isControlSupported } from '@main/utils/controlSupport';
import { disposeTelemetry, reportLostProcesses, telemetryService } from '@main/services/telemetry';
import { flushDriftLog, installDriftReporter } from '@main/claudeContract';
import { databaseService, MigrationRefusedError } from '@main/db';
import { disposeMemory, memoryWatcher, startMemoryBadges } from '@main/services/memory';
import { disposeGit, hasGit } from '@main/services/git';
import {
  detectClaudeCli,
  disposeClaude,
  redetectClaudeCli,
  folderTranscripts,
  hookEvents,
  hookServer,
  tokenStatsService,
} from '@main/services/claude';
import {
  activityEvents,
  activityMonitor,
  commandPriorityService,
  cpuBudgetService,
  disposeSession,
  noteHookSession,
  ptyRegistry,
  sessionCounts,
  sessionRollover,
  setTaskInbox,
  taskSessionService,
  supervisorService,
  trackActivity,
} from '@main/services/session';
import type { TaskSessionPorts } from '@main/services/session';
import { disposeUsage, limitNotice, logLimitEvent, usageLimitService } from '@main/services/usage';
import { ensureOrchestratorTask, setTaskLifecyclePort, taskEvents } from '@main/services/tasks';
import { appLinkCreatedPrs } from '@main/services/review';
import {
  disposeProjects,
  gitPresenceWatcher,
  startProjectGitWatches,
} from '@main/services/projects';
import { disposePorts, portsConfigWatcher } from '@main/services/ports';
import { claudeUpdateService, disposeClaudeUpdate } from '@main/services/claude/update';
import { autoUpdateService, disposeAppUpdate } from '@main/services/appUpdate';
import { disposeHealth } from '@main/services/health';
import { languageServers } from '@main/lsp';
import { wizardHost } from '@main/wizard';
import { cleanupWizardsAtBoot, registerAllIpc } from '@main/ipc';
import { linkOpenerDeps } from './linkOpenerDeps';
import { createWindow } from './window';
import { launchPathSettled } from './boot';
import { installAppMenu, setAppMenu } from './menu';
import { startDevMemoryLog } from './devMemory';
import { caught } from '@shared/caught';

// The single-instance lock is taken in entry.ts, before this loads. Every
// module is imported here, before `ready`, so none may touch the app at load;
// the control API stays dynamic, as its load may fail and must not stop boot.

/** Main's one door from a link to the OS, which re-classifies every request: IPC's and every window's. */
const links = app
  .whenReady()
  .then(() =>
    createLinkOpener(linkOpenerDeps({ getTask: (taskId) => databaseService.getTask(taskId) })),
  );

let opening: Promise<void> | null = null;

/**
 * Open Dash's window, at boot and from the Dock (macOS). One at a time: a fast
 * second Dock click, or one during boot, finds no window yet and would open another.
 */
function openWindow(): Promise<void> {
  opening ??= links
    .then((opener) => void createWindow(opener))
    .finally(() => {
      opening = null;
    });
  return opening;
}

// Before any window opens or process starts.
let quitting = false;
reportLostProcesses(
  app,
  (event, properties) => telemetryService.capture(event, properties),
  () => quitting,
);

const booted = app.whenReady().then(async () => {
  // The auto-updater (the packaged app only, so never a run on its data under
  // --real-data; disabled on Windows custom builds) starts before anything that
  // can throw: a release that fails to boot must still take the next one.
  if (app.isPackaged && !process.argv.includes('--dev') && process.platform !== 'win32') {
    autoUpdateService.initialize();
  }

  // Claude Code contract drift (claudeContract/): the local log, ready before
  // the first hook or listing arrives.
  installDriftReporter({
    dir: app.getPath('userData'),
    send: (report) => telemetryService.captureDrift(report),
  });

  // Initialize database, with the project watches, so no project change
  // misses them; each does nothing until its own start below.
  // On the installed app's data, an older installed Dash must still open the
  // database after this build has run, so a schema change waits for consent.
  databaseService.initialize({
    hasGit,
    transcriptsIn: folderTranscripts,
    watches: {
      syncMemoryWatches: (projects) => void memoryWatcher.sync(projects),
      syncGitPresenceWatches: (projects) => gitPresenceWatcher.sync(projects),
    },
    shared: ({ off: undefined, on: 'refuse', migrate: 'backup' } as const)[realData()],
  });

  // Tasks' env values kept in plain text, encrypted once there is a keychain
  // (safeStorage needs the app ready).
  databaseService.sealPlainTaskEnvs({ skip: realData() !== 'off' });

  // Start hook server (must be ready before any PTY spawns).
  // Before start: the first hook already reports to session and usage.
  hookServer.connect({
    activity: activityMonitor,
    setTaskInbox,
    noteHookSession,
    noteToolEnd: appLinkCreatedPrs,
    isHookTarget: (id) => taskSessionService.isHookTarget(id),
    usage: {
      noteLimitOver: () => usageLimitService.noteLimitOver(),
      noteRateLimited: (ptyId, text) => usageLimitService.noteRateLimited(ptyId, text),
      limitNotice,
      logLimitEvent,
    },
  });
  await hookServer.start();

  // Archiving and deleting a task reach lsp and the wizard host through
  // the task lifecycle's port; wired before its callers (control, IPC) start.
  setTaskLifecyclePort({
    disposeLanguageServers: (worktreePath) => languageServers.disposeWorktree(worktreePath),
    cancelWizards: (taskId) => wizardHost().cancelForTask(taskId),
  });

  // Wired before any task session starts (IPC and the control API both
  // start them). Dash access comes from the control API once it runs; a
  // session started without it has none.
  let controlAccess: Pick<TaskSessionPorts, 'sessionAccess'> | null = null;
  taskSessionService.connect({
    sessionAccess: (task) => controlAccess?.sessionAccess(task) ?? null,
    taskListChanged: (projectId) => taskEvents.emitChanged(projectId),
  });

  // Before any session starts: its commands read the files these write.
  cpuBudgetService.start();
  commandPriorityService.start();

  // Dash's orchestrator, before IPC answers for it. Not on the installed app's
  // data (--real-data): an installed Dash older than this build would list its
  // rows as one more project. Never blocks boot.
  if (realData() === 'off' && isControlSupported()) {
    await ensureOrchestratorTask(app.getPath('userData')).catch((err: unknown) =>
      caught('main.orchestrator', err, 'the orchestrator failed to set up'),
    );
  }

  // Control API for agents (dashctl). Never blocks boot.
  try {
    const control = await import('@main/control');
    controlAccess = control.sessionAccessPort;
    await control.startControl();
  } catch (err) {
    caught('main.control', err, 'the control API failed to start');
  }

  // Before IPC, so the renderer's drawer tabs carry none of the last run's dead
  // service tabs.
  cleanupWizardsAtBoot();
  registerAllIpc({
    // Lazy, as the control API may have failed to load above.
    control: {
      setOrchestratorAccess: async (enabled) =>
        (await import('@main/control')).setOrchestratorAccess(enabled),
      setOrchestratorEnabled: async (enabled) =>
        (await import('@main/control')).setOrchestratorEnabled(enabled),
      controlInfo: async () => (await import('@main/control')).controlInfo(),
      // Only a loaded control opens a prompt, so a failed import means a stray answer.
      answerOrchestratorAccess: async (answer) =>
        (await import('@main/control').catch(() => null))?.answerOrchestratorAccess(answer),
    },
    links: await links,
    menu: { setAppMenu },
  });

  // Watch every project's Claude memory for the project rows' "new memories" badge.
  void startMemoryBadges();
  // Follow each project's folder gaining or losing git while Dash runs.
  startProjectGitWatches();
  // Keep each live worktree task's ports in step with its .dash/ports.json.
  portsConfigWatcher.start();

  // The app menu, until the renderer pushes its command items.
  installAppMenu();

  await openWindow();

  void tokenStatsService.backfillPending();

  activityMonitor.start();
  // Turns, waits and failed turns as analytics, and the sessions working at
  // once for the daily usage snapshot (docs/telemetry.md).
  trackActivity(
    { activity: activityEvents, hooks: hookEvents, tasks: taskEvents },
    (event, props) => telemetryService.capture(event, props),
  );
  activityEvents.on('change', (all) => telemetryService.noteSessions(sessionCounts(all)));
  telemetryService.setUsageSource({
    counts: () => {
      const open = databaseService.getListedProjects().filter((p) => !p.archivedAt);
      const openTasks = open.reduce(
        (n, p) => n + databaseService.getTasks(p.id).filter((t) => !t.archivedAt).length,
        0,
      );
      return { projects: open.length, openTasks };
    },
    isForeground: isAppFocused,
  });

  // Supervisor reconcile loop: `claude agents --json` is the truth for task
  // sessions Dash was not around to see (restart, idle stop, sleep).
  supervisorService.startPolling();

  // Jobs that started on an older settings file than this build writes.
  sessionRollover.start();

  // Live sessions on an older Claude Code than the installed one.
  claudeUpdateService.start();

  // The memory log is a dev tool for finding causes, never in a packaged build.
  if (!app.isPackaged) startDevMemoryLog();

  // Crash resilience: persist terminal mirrors every 60s (quit and kill
  // paths persist too — this only bounds what a hard crash can lose).
  setInterval(() => ptyRegistry.persistMirrors(), 60_000);

  // Cached for the settings UI. Probed again, after the first probe so its
  // answer can't land last, when the login shell's background read changed
  // the PATH boot started on.
  void Promise.all([detectClaudeCli(), launchPathSettled]).then(([, changed]) => {
    if (changed) void redetectClaudeCli();
  });
});

void booted.catch((err: unknown) => {
  // Elsewhere a boot error is the last-resort handler's (boot.ts), which
  // keeps Dash running. On the installed app's data that would leave a
  // windowless run holding its lock and database, so it stops instead.
  if (realData() === 'off') throw err;
  console.error(
    err instanceof MigrationRefusedError
      ? `[dash] This build would migrate the installed app's app.db (${err.changes.join(', ')}), which an older installed Dash may fail to open. To migrate it, after a backup beside it: pnpm dev --real-data --migrate`
      : `[dash] Stopped a run on the installed app's data: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
  );
  app.exit(1);
});

app.on('second-instance', () => {
  bringToFront();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  void (async () => {
    // A Dock click during the first boot waits for it: the window must open
    // after its IPC is registered.
    await booted;
    if (!mainWindow()) await openWindow();
  })().catch((err: unknown) => {
    // Dash stays up, windowless; the Dock icon tries again on the next click.
    caught('main.activate', err, 'reopening the window failed');
  });
});

/**
 * What quit disposes, in order: the hook server stops before the PTYs die, and
 * telemetry goes last, to send what the others reported. Nothing closes the
 * database: the process's exit closes it and folds the WAL in, and a close
 * before that would refuse a task start still landing in the exit window.
 */
const QUIT_STEPS: readonly (readonly [name: string, run: () => unknown])[] = [
  ['appUpdate', disposeAppUpdate],
  ['claude', disposeClaude],
  // Removes the control API's port file.
  ['control', async () => (await import('@main/control')).stopControl()],
  ['claudeUpdate', disposeClaudeUpdate],
  ['health', disposeHealth],
  ['usage', disposeUsage],
  ['session', disposeSession],
  // A shutdown handshake, SIGKILL after each server's budget.
  ['lsp', () => languageServers.shutdownAll()],
  ['git', disposeGit],
  ['projects', disposeProjects],
  ['ports', disposePorts],
  ['memory', disposeMemory],
  ['claudeContract', flushDriftLog],
  ['telemetry', disposeTelemetry],
];

// Set once cleanup has finished so the re-issued quit passes straight through.
let quitCleanupComplete = false;

app.on('before-quit', (event) => {
  // Second pass (after cleanup re-issues app.quit()): let the quit proceed.
  if (quitCleanupComplete) return;
  quitting = true;
  telemetryService.noteQuitting();
  // Hold the quit so the attach clients and shells can exit gracefully (and,
  // with stopSessionsOnQuit, the supervisor gets its `claude stop` calls).
  event.preventDefault();

  // Hard safety net: never let a hung cleanup wedge the quit. app.exit bypasses
  // before-quit entirely and force-terminates.
  const forceExit = setTimeout(() => app.exit(0), 8000);

  const started = Date.now();
  void (async () => {
    // One step failing must not keep the rest from running.
    for (const [name, run] of QUIT_STEPS) {
      try {
        await run();
      } catch (err) {
        caught(`quit.${name}`, err, 'not disposed');
      }
    }

    // Cleanup done — cancel the safety net and let the re-issued quit through.
    clearTimeout(forceExit);
    // The smoke run reads this line: Dash's own share of a quit, up to where
    // Electron takes over (its teardown after that stretches to seconds under
    // load), logged only once the re-issued quit has gone through.
    app.once('will-quit', () => console.log(`[main] quit: through in ${Date.now() - started}ms`));
    quitCleanupComplete = true;
    // Not inline: a quick cleanup ends inside Electron's own quit call, which
    // would reset its quitting flag after this nested one, leaving Dash up.
    setImmediate(() => app.quit());
  })();
});
