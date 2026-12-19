import { unwiredPort } from '@main/utils/unwiredPort';

/**
 * What archiving and deleting a task tell the modules above the services:
 * lsp (the worktree's language servers) and the wizard host (its runs).
 * main.ts sets it before IPC and the control API start, the only callers of
 * taskLifecycle. The default does nothing, as neither has started before
 * then, and says once that it was reached.
 */

export interface TaskLifecyclePort {
  /** Stop the language servers of a worktree (lsp's languageServers.disposeWorktree). */
  disposeLanguageServers(worktreePath: string): Promise<void>;
  /** Cancel the task's wizard runs (the wizard host's cancelForTask). */
  cancelWizards(taskId: string): Promise<void>;
}

const NONE: TaskLifecyclePort = unwiredPort('taskLifecycle', {
  disposeLanguageServers: async () => {},
  cancelWizards: async () => {},
});
let port: TaskLifecyclePort = NONE;

export function setTaskLifecyclePort(next: TaskLifecyclePort): void {
  port = next;
}

export function taskLifecyclePort(): TaskLifecyclePort {
  return port;
}
