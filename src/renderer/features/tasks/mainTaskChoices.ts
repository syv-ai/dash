import { groupTasks, mainTaskOf } from '@shared/mainTask';
import type { Task } from '@shared/types';

interface TaskLists {
  tasksByProject: Record<string, Task[]>;
}

/** The tasks of a project one can go under: its top level. A fresh array: read it with useShallow. */
export const selectMainTaskChoices = (s: TaskLists, projectId: string): Task[] =>
  groupTasks(s.tasksByProject[projectId] ?? []).map((g) => g.task);

/** Those `task` can move under: not itself, nor the one it is under. A fresh array, as above. */
export const selectMoveTargets = (s: TaskLists, task: Task): Task[] => {
  const now = mainTaskOf(s.tasksByProject[task.projectId] ?? [], task.id)?.id;
  return selectMainTaskChoices(s, task.projectId).filter((t) => t.id !== task.id && t.id !== now);
};
