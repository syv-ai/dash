import { spawn } from 'child_process';
import { getRawDb, DatabaseService } from '@main/db';
import { ServiceRunner, WorkspacePortsRuntime, portLivenessService } from '@main/services/ports';
import { stripHostTerminalEnv } from '@main/services/claude';
import { broadcast } from '@main/utils/broadcast';
import { killPidTree, killTree } from '@main/utils/killTree';
import { listeningPids } from '@main/utils/listeningPids';
import { processName } from '@main/utils/processName';
import { toastRenderer } from '@main/utils/toast';
import { DrawerTabsService } from './DrawerTabsService';
import { hasPty, killPty, readPtyText, startCommandPty } from './ptyManager';
import { commandShell } from './ptyShellConfig';
import { terminalSnapshotService } from './TerminalSnapshotService';

/**
 * The app's one drawer-tabs service and ServiceRunner: the ports drawer (ipc)
 * and `dashctl services` (control, through appDeps) share them, so a service
 * started in one shows in the other. Built on first use, as the database
 * opens after the modules load.
 */

let drawerTabs: DrawerTabsService | null = null;

export function getDrawerTabs(): DrawerTabsService {
  if (!drawerTabs) {
    const db = getRawDb();
    if (!db) throw new Error('Database not initialized');
    drawerTabs = new DrawerTabsService(db);
  }
  return drawerTabs;
}

/** How long a stop command may run before it is ended as hung. */
const EXEC_TIMEOUT_MS = 60_000;

/** Short-lived command via the user's shell; never rejects. */
function execViaShell(command: string, cwd: string): Promise<{ code: number; stderrTail: string }> {
  return new Promise((resolve) => {
    const shell = commandShell(command);
    // A login shell sources the user's rc files, so it would boot the host
    // terminal's shell integration off inherited env (see hostTerminalEnv).
    // stdout is ignored: an unread pipe fills and stalls a chatty command.
    const child = spawn(shell.file, shell.args, {
      cwd,
      env: stripHostTerminalEnv(process.env),
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: shell.verbatim,
    });
    let timedOut = false;
    // The tree: on Windows the command runs under cmd.exe.
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, EXEC_TIMEOUT_MS);
    let stderr = '';
    child.stderr.on('data', (c) => {
      stderr = (stderr + String(c)).slice(-400);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stderrTail: String(err.message) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const tail = timedOut ? `Timed out after ${EXEC_TIMEOUT_MS / 1000} s` : stderr.trim();
      resolve({ code: code ?? 1, stderrTail: tail });
    });
  });
}

let runner: ServiceRunner | null = null;

export function getServiceRunner(): ServiceRunner {
  if (!runner) {
    runner = new ServiceRunner({
      getTaskPath: (taskId) => DatabaseService.getTask(taskId)?.path,
      getPorts: (taskId) => WorkspacePortsRuntime.getPortsForTask(taskId),
      portEnv: (taskId) => WorkspacePortsRuntime.getEnvForTask(taskId),
      clearSnapshot: (tabId) => {
        void terminalSnapshotService.deleteSnapshot(tabId);
      },
      drawerTabsAdd: (taskId, opts) => getDrawerTabs().add(taskId, opts),
      drawerTabsCloseIfExists: (tabId) => getDrawerTabs().close(tabId),
      startPty: startCommandPty,
      killPty,
      ptyAlive: hasPty,
      exec: execViaShell,
      commandShell,
      listeningPids,
      processName,
      killPid: killPidTree,
      liveness: (taskId, hostPort) => portLivenessService.getStates(taskId)[hostPort] ?? 'unknown',
      notifyChanged: (taskId) => broadcast('ports:service:changed', { taskId }),
      toast: toastRenderer,
      focusTab: (taskId, tabId, opts) =>
        broadcast('ports:service:focusTab', { taskId, tabId, reset: opts?.reset ?? false }),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ptyText: readPtyText,
    });
  }
  return runner;
}
