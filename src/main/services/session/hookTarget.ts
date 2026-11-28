import { DatabaseService } from '@main/db';
import { activityMonitor } from './ActivityMonitor';
import { hasPty, isRemovingSession } from './ptyManager';

/**
 * Whether a hook posted for `id` is one of Dash's task sessions (HookServer's
 * PTY validator). Hooks are keyed by task id and fire for a task's session
 * whether or not an attach client is open, so a task with a recorded
 * supervisor job is always accepted, and its activity entry made. Never while
 * the task's session is being removed: the dying session's last hooks would
 * bring back an entry (and a "finished" notice) for a task about to go.
 */
export function isHookTarget(id: string): boolean {
  if (isRemovingSession(id)) return false;
  if (hasPty(id) || activityMonitor.has(id)) return true;
  const task = DatabaseService.getTask(id);
  if (!task?.jobId || DatabaseService.isTaskShelved(task)) return false;
  activityMonitor.ensure(id);
  return true;
}
