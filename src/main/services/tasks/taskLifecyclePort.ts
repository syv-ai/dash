import { unwiredPort } from '@main/utils/unwiredPort';

/**
 * What archiving and deleting a task tell the modules above the services:
 * lsp (the worktree's language servers), the wizard host (its runs) and the
 * conversation view (what it holds of its session).
 * main.ts sets it before IPC and the control API start, the only callers of
 * taskLifecycle. The default does nothing, as neither has started before
 * then, and says once that it was reached.
 */

export interface TaskLifecyclePort {
  /** Stop the language servers of a worktree (lsp's languageServers.disposeWorktree). */
  disposeLanguageServers(worktreePath: string): Promise<void>;
  /** Cancel the task's wizard runs (the wizard host's cancelForTask). */
  cancelWizards(taskId: string): Promise<void>;
  /** Drop what a deleted task's session said of itself (conversation's liveConversations.forget). */
  forgetConversation(taskId: string): void;
}

const NONE: TaskLifecyclePort = unwiredPort('taskLifecycle', {
  disposeLanguageServers: async () => {},
  cancelWizards: async () => {},
  forgetConversation: () => {},
});
let port: TaskLifecyclePort = NONE;

export function setTaskLifecyclePort(next: TaskLifecyclePort): void {
  port = next;
}

export function taskLifecyclePort(): TaskLifecyclePort {
  return port;
}
