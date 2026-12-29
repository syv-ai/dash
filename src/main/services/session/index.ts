import { caught } from '@shared/caught';
import { cpuBudgetService } from './CpuBudgetService';
import { taskSessionService } from './TaskSessionService';
import { sessionRollover } from './SessionRollover';
import { supervisorService } from './SupervisorService';
import { removeKeptScratch } from './keptScratch';
import { removeShellHistory } from './ptyShellConfig';
import { forgetInbox } from './taskInbox';
import { removeTaskSettings } from './taskSettings';

export { activityEvents, activityMonitor } from './ActivityMonitor';
export type { ActivityTiming } from './ActivityMonitor';
export { sessionCounts, trackActivity } from './activityTelemetry';
export { commandPriorityService } from './CommandPriorityService';
export { cpuBudgetService } from './CpuBudgetService';
export { ptyRegistry } from './PtyRegistry';
export { startCommandPty, startPty } from './shellPty';
export { tellRestartFailures, type RestartFailure } from './restartToast';
export { UntrustedWorkspaceError, taskSessionService } from './TaskSessionService';
export type { Restarted, SessionAccess, SleepReason, TaskSessionPorts } from './TaskSessionService';
export { getDrawerTabs, getServiceRunner } from './drawerRuntime';
export { remoteControlService, type RemoteControlStatus } from './RemoteControlService';
export { sessionRollover } from './SessionRollover';
export { supervisorService } from './SupervisorService';
export { activityFromSupervisor, isJobRunning } from './supervisorSession';
export {
  InboxWriteError,
  dropTaskInbox,
  getTaskInbox,
  postToInbox,
  setTaskInbox,
  taskMessageLog,
} from './taskInbox';
export { startSignIn } from './signInPty';
export {
  ConversationUnreadableError,
  hasConversation,
  isMidTurn,
  noteHookSession,
  onTaskSessionMoved,
  onTaskSessionNoted,
  owedCopy,
  setTaskSession,
  startHomeOf,
  taskConversation,
} from './taskSessions';
export type { TaskInbox, TaskMessageLog } from './taskInbox';
/** @internal Test seam: the control tests' fixtures build a message log. */
export type { TaskMessageRecord } from './taskInbox';
export { TerminalMirror } from './TerminalMirror';
export { terminalSnapshotService } from './TerminalSnapshotService';

/** Drop what session holds for a deleted task: its inbox, shell history, settings file and kept scratch files. */
export function forgetSessionTask(taskId: string): void {
  const steps: readonly [string, (taskId: string) => void][] = [
    ['inbox', forgetInbox],
    ['shell history', removeShellHistory],
    ['settings file', removeTaskSettings],
    ['kept scratch files', removeKeptScratch],
  ];
  // One failing step must not keep the others from running.
  for (const [what, forget] of steps) {
    try {
      forget(taskId);
    } catch (err) {
      caught('session.forgetTask', err, `the ${what} of ${taskId} stays`);
    }
  }
}

/**
 * Stop the reconcile loop and the CPU budget's writes, then end every PTY
 * (quit). Task sessions keep running under the supervisor; only the attach
 * clients and shells exit.
 */
export async function disposeSession(): Promise<void> {
  sessionRollover.stop();
  cpuBudgetService.dispose();
  supervisorService.stopPolling();
  await taskSessionService.quit();
}
