import { execFile, spawn } from 'child_process';
import { getRawDb, DatabaseService } from '@main/db';
import { ServiceRunner, WorkspacePortsRuntime, portLivenessService } from '@main/services/ports';
import { stripHostTerminalEnv } from '@main/services/claude';
import { broadcast } from '../../utils/broadcast';
import { toastRenderer } from '../../utils/toast';
import { DrawerTabsService } from './DrawerTabsService';
import { hasPty, killPty, readPtyText, startCommandPty } from './ptyManager';
import { terminalSnapshotService } from './TerminalSnapshotService';

/**
 * The app's one ServiceRunner and drawer-tabs service: the ports drawer (ipc)
 * and `dashctl services` (control, through appDeps) share them, so a service
 * started in one shows in the other.
 */

let drawerTabs: DrawerTabsService | null = null;

export function initDrawerTabsService(): DrawerTabsService {
  if (!drawerTabs) {
    const db = getRawDb();
    if (!db) throw new Error('Database not initialized');
    drawerTabs = new DrawerTabsService(db);
  }
  return drawerTabs;
}

/** Short-lived command via the user's login shell; never rejects. */
function execViaShell(command: string, cwd: string): Promise<{ code: number; stderrTail: string }> {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/sh';
    // A login shell sources the user's rc files, so it would boot the host
    // terminal's shell integration off inherited env (see hostTerminalEnv).
    const child = spawn(shell, ['-lc', command], {
      cwd,
      env: stripHostTerminalEnv(process.env),
    });
    let stderr = '';
    child.stderr.on('data', (c) => {
      stderr = (stderr + String(c)).slice(-400);
    });
    child.on('error', (err) => resolve({ code: 127, stderrTail: String(err.message) }));
    child.on('close', (code) => resolve({ code: code ?? 1, stderrTail: stderr.trim() }));
  });
}

/** PIDs listening on a TCP port. Exit 1 = nothing listening; ENOENT = no lsof. */
function lsofPids(port: number): Promise<number[]> {
  return new Promise((resolve) => {
    execFile('lsof', ['-ti', `tcp:${port}`], (err, stdout) => {
      if (err) return resolve([]);
      resolve(
        stdout
          .split('\n')
          .map((l) => parseInt(l.trim(), 10))
          .filter((n) => Number.isInteger(n) && n > 0),
      );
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
      drawerTabsAdd: (taskId, opts) => initDrawerTabsService().add(taskId, opts as never),
      drawerTabsCloseIfExists: (tabId) => initDrawerTabsService().close(tabId),
      startPty: (opts) => startCommandPty(opts as never),
      killPty: (id) => killPty(id),
      ptyAlive: (id) => hasPty(id),
      exec: execViaShell,
      lsofPids,
      killPid: (pid) => {
        try {
          process.kill(pid, 'SIGTERM');
        } catch {
          /* already gone or not permitted */
        }
      },
      liveness: (taskId, hostPort) => portLivenessService.getStates(taskId)[hostPort] ?? 'unknown',
      notifyChanged: (taskId) => broadcast('ports:service:changed', { taskId }),
      toast: toastRenderer,
      focusTab: (taskId, tabId, opts) =>
        broadcast('ports:service:focusTab', { taskId, tabId, reset: opts?.reset ?? false }),
      shell: process.env.SHELL || '/bin/sh',
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ptyText: readPtyText,
    });
  }
  return runner;
}
