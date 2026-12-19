import { getRawDb, DatabaseService } from '@main/db';
import { ServiceRunner, WorkspacePortsRuntime, portLivenessService } from '@main/services/ports';
import { broadcast } from '@main/utils/broadcast';
import { killPidTree } from '@main/utils/killTree';
import { listeningPids } from '@main/utils/listeningPids';
import { processName } from '@main/utils/processName';
import { toastRenderer } from '@main/utils/toast';
import { DrawerTabsService } from './DrawerTabsService';
import { ptyRegistry } from './PtyRegistry';
import { startCommandPty } from './shellPty';
import { commandShell } from './ptyShellConfig';
import { execViaShell } from './shellExec';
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
      startPty: (opts) => startCommandPty({ ...opts, kind: 'service' }),
      killPty: (id) => void ptyRegistry.kill(id),
      ptyAlive: (id) => ptyRegistry.has(id),
      exec: execViaShell,
      commandShell,
      listeningPids,
      processName,
      killPid: killPidTree,
      liveness: (taskId, hostPort) => portLivenessService.getStates(taskId)[hostPort] ?? 'unknown',
      notifyChanged: (taskId) => broadcast('service:changed', { taskId }),
      toast: toastRenderer,
      focusTab: (taskId, tabId, opts) =>
        broadcast('service:focusTab', { taskId, tabId, reset: opts?.reset ?? false }),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ptyText: (id, lines) => ptyRegistry.readText(id, lines),
    });
  }
  return runner;
}
