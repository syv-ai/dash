import type { Task } from '@shared/types';
import { inGroupOrder } from '@shared/mainTask';

/* The rules the projects module and the keymap apply as the lists and the selection change. */

type TasksByProject = Record<string, Task[]>;

/** The set without `taskId`: the same set when it lacks it, so its readers don't re-render. */
export function withoutTask(prev: Set<string>, taskId: string): Set<string> {
  if (!prev.has(taskId)) return prev;
  const next = new Set(prev);
  next.delete(taskId);
  return next;
}

/** The rotation order without tasks that no longer exist, or null when it
 *  needs no change (or nothing has loaded yet). */
export function prunedRotationOrder(
  tasksByProject: TasksByProject,
  rotationOrder: readonly string[],
): string[] | null {
  const allTaskIds = new Set(
    Object.values(tasksByProject)
      .flat()
      .map((t) => t.id),
  );
  if (allTaskIds.size > 0 && rotationOrder.length > 0) {
    const pruned = rotationOrder.filter((id) => allTaskIds.has(id));
    if (pruned.length !== rotationOrder.length) return pruned;
  }
  return null;
}

/** Every listed project has had its tasks loaded. Matched by id, as a late
 *  load for a project that left the list can leave its entry behind. */
export function allTasksLoaded(
  projects: readonly { id: string }[],
  tasksByProject: TasksByProject,
): boolean {
  return projects.every((p) => p.id in tasksByProject);
}

/**
 * The active task is gone (deleted or archived) and should be deselected:
 * asked only once every project's tasks have loaded, so tasks loading out of
 * order across projects don't clear it early.
 */
export function shouldDeselectActiveTask(
  activeTaskId: string | null,
  projects: readonly { id: string }[],
  tasksByProject: TasksByProject,
  find: (id: string) => Task | undefined,
): boolean {
  if (!activeTaskId || projects.length === 0) return false;
  if (!allTasksLoaded(projects, tasksByProject)) return false;
  const current = find(activeTaskId);
  return !(current && !current.archivedAt);
}

/** The tasks Ctrl+Tab walks: live, not archived, not excluded, in the
 *  persisted rotation order (unknown tasks last, in the sidebar's order). */
export function rotationTasksOf(
  tasksByProject: TasksByProject,
  liveTaskIds: readonly string[],
  rotationExclusions: ReadonlySet<string>,
  rotationOrder: readonly string[],
): Task[] {
  const live = new Set(liveTaskIds);
  const tasks: Task[] = [];
  for (const projectTasks of Object.values(tasksByProject)) {
    for (const task of inGroupOrder(projectTasks)) {
      if (live.has(task.id) && !rotationExclusions.has(task.id)) {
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
  if (currentIdx === -1) return (direction === 1 ? tasks[0] : tasks.at(-1))!.id;
  const nextIdx = (currentIdx + direction + tasks.length) % tasks.length;
  return tasks[nextIdx]!.id;
}
