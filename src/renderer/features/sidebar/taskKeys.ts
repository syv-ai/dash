import type { Task } from '@shared/types';
import { selectTask } from '@renderer/features/tasks';
import { focus } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';

type TaskRef = Pick<Task, 'id' | 'projectId'>;

const isActive = (task: TaskRef) => useProjects.getState().activeTaskId === task.id;

/** Space on a task's row: show the task, focus staying in the list. */
export function showTask(task: TaskRef): void {
  if (isActive(task)) return;
  focus.keepOnSwitch(task.id);
  selectTask(task.projectId, task.id);
}

/** Enter on a task's row: show it and go to the pane it was left in (else its agent terminal). */
export function openTask(task: TaskRef): void {
  // A switch lands there itself, once its panes are on screen.
  if (isActive(task)) focus.resume(task.id);
  else selectTask(task.projectId, task.id);
}
