import { discardInitialPrompt, killAll } from './ptyManager';
import { sessionRollover } from './SessionRollover';
import { supervisorService } from './SupervisorService';
import { removeShellHistory } from './ptyShellConfig';
import { forgetInbox } from './taskInbox';
import { removeTaskSettings } from './taskSettings';

export { activityEvents, activityMonitor } from './ActivityMonitor';
export type { ActivityTiming } from './ActivityMonitor';
export { sessionCounts, trackActivity } from './activityTelemetry';
export { isHookTarget } from './hookTarget';
export {
  UntrustedWorkspaceError,
  getUntrustedRoot,
  killByOwner,
  persistAllMirrors,
  ptyCounts,
  killPtyAwait,
  listForTask,
  recheckWorkspaceTrust,
  releasePageClients,
  removeTaskSession,
  resizePty,
  restartAndStartTaskSession,
  restartTaskSession,
  refreshTaskSettings,
  runTrustPrompt,
  sendRemoteControl,
  setAppIsDark,
  setCommitAttribution,
  setInitialPrompt,
  setSessionAccess,
  setStopSessionsOnQuit,
  setTaskListChanged,
  startDirectPty,
  startPty,
  startSessionAttach,
  startTaskSession,
  stopTaskSession,
  writePty,
} from './ptyManager';
export type { SessionAccess, SessionAccessPort } from './ptyManager';
export { getDrawerTabs, getServiceRunner } from './drawerRuntime';
export { remoteControlService } from './RemoteControlService';
export { sessionRollover } from './SessionRollover';
export { supervisorService } from './SupervisorService';
export {
  InboxWriteError,
  dropTaskInbox,
  getTaskInbox,
  postToInbox,
  setTaskInbox,
  taskMessageLog,
} from './taskInbox';
export { noteHookSession } from './taskSessions';
export type { TaskInbox, TaskMessageLog } from './taskInbox';
/** @internal Test seam: the control tests' fixtures build a message log. */
export type { TaskMessageRecord } from './taskInbox';
export { TerminalMirror } from './TerminalMirror';
export { terminalSnapshotService } from './TerminalSnapshotService';

/** Drop what session holds for a deleted task: its inbox, unsent first prompt, shell history and settings file. */
export function forgetSessionTask(taskId: string): void {
  const steps: readonly [string, (taskId: string) => void][] = [
    ['inbox', forgetInbox],
    ['initial prompt', discardInitialPrompt],
    ['shell history', removeShellHistory],
    ['settings file', removeTaskSettings],
  ];
  // One failing step must not keep the others from running.
  for (const [what, forget] of steps) {
    try {
      forget(taskId);
    } catch (err) {
      console.warn(`[session] forgetting the ${what} of ${taskId} failed:`, err);
    }
  }
}

/**
 * Stop the reconcile loop, then end every PTY (quit). Task sessions keep
 * running under the supervisor; only the attach clients and shells exit.
 */
export async function disposeSession(): Promise<void> {
  sessionRollover.stop();
  supervisorService.stopPolling();
  await killAll();
}
