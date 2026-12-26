import type { DeleteTaskOptions, Task } from '@shared/types';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** Open the delete-task dialog on the task `id`. */
export function askDeleteTask(id: string): void {
  const task = selectTaskById(useProjects.getState(), id);
  if (task) useUi.getState().setDeleteTaskTarget(task);
}

/** Open the "Move under" dialog on the task `id`. */
export function askMoveTask(id: string): void {
  const task = selectTaskById(useProjects.getState(), id);
  if (task) useUi.getState().setMoveTaskTarget(task);
}

/** Open the task settings dialog on the task `id`. */
export function openTaskSettings(id: string): void {
  const task = selectTaskById(useProjects.getState(), id);
  if (task) useUi.getState().setTaskSettingsTarget(task);
}

/**
 * The delete-task dialog's confirm: delete the task it shows, then close it.
 * A delete that fails (main's toast says why) leaves the dialog open.
 */
export async function confirmDeleteTask(task: Task, options?: DeleteTaskOptions): Promise<void> {
  if (!(await useProjects.getState().deleteTask(task, options))) return;
  if (useUi.getState().deleteTaskTarget?.id === task.id) useUi.getState().setDeleteTaskTarget(null);
}
