import type { DeleteTaskOptions, Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/**
 * The delete-task dialog's confirm: delete the task it shows, then close it.
 * A delete that fails (main's toast says why) leaves the dialog open.
 */
export async function confirmDeleteTask(task: Task, options?: DeleteTaskOptions): Promise<void> {
  if (!(await useProjects.getState().deleteTask(task, options))) return;
  if (useUi.getState().deleteTaskTarget?.id === task.id) useUi.getState().setDeleteTaskTarget(null);
}
