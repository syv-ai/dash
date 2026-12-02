import { broadcast } from '@main/utils/broadcast';

/**
 * "A project changed" in main (the control API added it, its folder became or
 * stopped being a git checkout), for the renderer (`project:changed`), which
 * reloads its list. Like `task:changed` (taskEvents.ts); the renderer's own
 * project edits reload themselves.
 */
export function broadcastProjectChanged(projectId: string): void {
  broadcast('project:changed', { projectId });
}
