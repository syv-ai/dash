import type { Task } from './types';

/*
 * A main task is a task with open tasks under it; nothing marks it. Two facts
 * sit on a task: what it is under (`parentTaskId`, which can change) and which
 * task created it (`createdByTaskId`, which can't). This is the one reading of
 * the first; `control/scope.ts` gives each its rights.
 */

type Linked = Pick<Task, 'id' | 'parentTaskId' | 'archivedAt'>;

/** A task at the top level, with the open tasks under it (none for most). */
export interface TaskGroup<T> {
  task: T;
  under: T[];
}

/**
 * One project's open tasks, grouped, in the order given. A task whose link
 * leads to no open task of the list (archived, deleted, another project's), or
 * to one that is under a task itself, stands at the top level: every open task
 * is in exactly one place, and nothing nests deeper than one level.
 */
export function groupTasks<T extends Linked>(tasks: readonly T[]): TaskGroup<T>[] {
  const open = new Map(tasks.filter((t) => !t.archivedAt).map((t) => [t.id, t]));
  const linkOf = (task: T): T | undefined =>
    task.parentTaskId && task.parentTaskId !== task.id ? open.get(task.parentTaskId) : undefined;
  const mainOf = (task: T): T | undefined => {
    const main = linkOf(task);
    return main && !linkOf(main) ? main : undefined;
  };
  const groups = new Map<string, TaskGroup<T>>();
  for (const task of open.values()) {
    if (!mainOf(task)) groups.set(task.id, { task, under: [] });
  }
  for (const task of open.values()) {
    const main = mainOf(task);
    if (main) groups.get(main.id)!.under.push(task);
  }
  return [...groups.values()];
}

/** The open tasks of one project, each main task followed by the tasks under it. */
export const inGroupOrder = <T extends Linked>(tasks: readonly T[]): T[] =>
  groupTasks(tasks).flatMap(({ task, under }) => [task, ...under]);

/** The main task `taskId` is under among its project's tasks; undefined at the top level. */
export const mainTaskOf = <T extends Linked>(tasks: readonly T[], taskId: string): T | undefined =>
  groupTasks(tasks).find(({ under }) => under.some((t) => t.id === taskId))?.task;

/** The open tasks under `taskId` among its project's tasks. */
export const tasksUnder = <T extends Linked>(tasks: readonly T[], taskId: string): T[] =>
  groupTasks(tasks).find(({ task }) => task.id === taskId)?.under ?? [];
