import { trimEnd } from '@shared/trimChars';
import type { Task } from '@shared/types';

/** An active task and its folder: all of a task that decides whose a file is. */
export interface TaskFolder {
  taskId: string;
  path: string;
}

/** The active tasks' folders. An archived task holds no file: nothing shows
 *  its notes or edits. */
export function activeTaskFolders(tasksByProject: Record<string, readonly Task[]>): TaskFolder[] {
  return Object.values(tasksByProject).flatMap((tasks) =>
    tasks.flatMap((task) => (task.archivedAt ? [] : [{ taskId: task.id, path: task.path }])),
  );
}

export const sameTaskFolders = (a: readonly TaskFolder[], b: readonly TaskFolder[]): boolean =>
  a.length === b.length && a.every((f, i) => f.taskId === b[i]!.taskId && f.path === b[i]!.path);

/**
 * The tasks whose folder holds a file most closely: a file in a worktree
 * under a main-checkout task's folder is the worktree task's. Tasks sharing one
 * folder all hold it, each with its own `within` (null: outside it).
 */
export function holdersOf(
  folders: readonly TaskFolder[],
  within: (folder: string) => string | null,
): { taskId: string; filePath: string }[] {
  let closest = -1;
  let holders: { taskId: string; filePath: string }[] = [];
  for (const { taskId, path } of folders) {
    const filePath = within(path);
    if (filePath === null) continue;
    const depth = trimEnd(path, '\\/').length;
    if (depth < closest) continue;
    if (depth > closest) [closest, holders] = [depth, []];
    holders.push({ taskId, filePath });
  }
  return holders;
}
