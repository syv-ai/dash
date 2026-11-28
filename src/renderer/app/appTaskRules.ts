import type { Task } from '@shared/types';

/*
 * The decisions App's effects take about tasks, lifted out of the effect
 * bodies unchanged so they can be pinned in Node (refactor plan D11) before
 * P7 moves each into its store or boot module.
 */

type TasksByProject = Record<string, Task[]>;

/** The tasks Ctrl+Tab walks: live, not archived, not excluded, in the
 *  persisted rotation order (unknown tasks last). */
export function rotationTasksOf(
  tasksByProject: TasksByProject,
  liveTaskIds: readonly string[],
  rotationExclusions: ReadonlySet<string>,
  rotationOrder: readonly string[],
): Task[] {
  const live = new Set(liveTaskIds);
  const tasks: Task[] = [];
  for (const projectTasks of Object.values(tasksByProject)) {
    for (const task of projectTasks) {
      if (!task.archivedAt && live.has(task.id) && !rotationExclusions.has(task.id)) {
        tasks.push(task);
      }
    }
  }
  if (rotationOrder.length > 0) {
    const orderMap = new Map(rotationOrder.map((id, i) => [id, i]));
    tasks.sort((a, b) => (orderMap.get(a.id) ?? Infinity) - (orderMap.get(b.id) ?? Infinity));
  }
  return tasks;
}

/** The task one step from the active one, wrapping; undefined with none.
 *  With no active task in the list, forward lands on the first. */
export function cycledTaskId(
  tasks: readonly Task[],
  activeTaskId: string | null,
  direction: 1 | -1,
): string | undefined {
  if (tasks.length === 0) return undefined;
  const currentIdx = tasks.findIndex((t) => t.id === activeTaskId);
  const nextIdx = (currentIdx + direction + tasks.length) % tasks.length;
  return tasks[nextIdx]!.id;
}
