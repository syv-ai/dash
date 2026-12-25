import { basename } from 'path';
import type { FolderKept } from '@main/services/worktree';
import { toastRenderer } from '@main/utils/toast';

/** A deleted task whose folder is still on disk. */
export interface TaskFolderKept {
  name: string;
  kept: FolderKept;
}

/** What stays, for a title. The task's name ends it: one like "Fix the login page" in front
 *  makes the title read as an order. */
function whatStays(tasks: readonly TaskFolderKept[]): string {
  const hasBranch = tasks.some(({ kept }) => kept.branch !== null);
  const [only] = tasks;
  if (only && tasks.length === 1) {
    return `${hasBranch ? 'Folder and branch' : 'Folder'} left on disk by ${only.name}`;
  }
  return `${hasBranch ? 'Folders and branches' : 'Folders'} left on disk by ${tasks.length} tasks`;
}

/** One task's line. Its branch comes before the reason, as a toast cuts its text at the end,
 *  and by name only where the folder's doesn't say it already. */
function keptLine({ path, reason, branch }: FolderKept): string {
  const folder = basename(path);
  if (!branch) return `${folder}: ${reason}`;
  return `${folder} and its branch${branch === folder ? '' : ` ${branch}`}: ${reason}`;
}

/**
 * Tells the person, once, which folders deleting a task, or a project's tasks,
 * left on disk: no task shows them any more.
 */
export function tellFoldersKept(ownerId: string, tasks: readonly TaskFolderKept[]): void {
  if (tasks.length === 0) return;
  toastRenderer({
    kind: 'warning',
    title: whatStays(tasks),
    description: tasks.map(({ kept }) => keptLine(kept)).join('\n'),
    whole: tasks
      .map(
        ({ kept: { path, reason, branch } }) =>
          `${path}${branch ? ` and its branch ${branch}` : ''}: ${reason}`,
      )
      .join('\n'),
    key: `folder-kept:${ownerId}`,
    lasting: true,
  });
}
