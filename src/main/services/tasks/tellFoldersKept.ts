import { basename } from 'path';
import type { FolderKept } from '@main/services/worktree';
import { toastRenderer } from '@main/utils/toast';

/** A deleted task whose folder is still on disk. */
export interface TaskFolderKept {
  name: string;
  kept: FolderKept;
}

/** What stays, for a title: a toast cuts its text, and the branch must not be what goes. */
function whatStays(tasks: readonly TaskFolderKept[]): string {
  const hasBranches = tasks.every(({ kept }) => kept.branch !== null);
  if (tasks.length === 1) {
    return `${tasks[0]!.name}'s folder ${hasBranches ? 'and branch are' : 'is'} still on disk`;
  }
  return `${tasks.length} tasks' folders ${hasBranches ? 'and branches ' : ''}are still on disk`;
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
    description: tasks.map(({ kept }) => `${basename(kept.path)}: ${kept.reason}`).join('\n'),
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
