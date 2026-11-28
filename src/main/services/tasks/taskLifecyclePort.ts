/**
 * What archiving and deleting a task tell the modules above the services:
 * lsp (the worktree's language servers) and the wizard host (its runs).
 * main.ts sets it before IPC and the control API start, the only callers of
 * TaskService. The default does nothing: neither has started before then.
 */
export interface TaskLifecyclePort {
  /** Stop the language servers of a worktree (lsp's languageServers.disposeWorktree). */
  disposeLanguageServers(worktreePath: string): Promise<void>;
  /** Cancel the task's wizard runs (the wizard host's cancelForTask). */
  cancelWizards(taskId: string): Promise<void>;
}

const NONE: TaskLifecyclePort = {
  disposeLanguageServers: async () => {},
  cancelWizards: async () => {},
};
let port: TaskLifecyclePort = NONE;

export function setTaskLifecyclePort(next: TaskLifecyclePort): void {
  port = next;
}

export function taskLifecycle(): TaskLifecyclePort {
  return port;
}
