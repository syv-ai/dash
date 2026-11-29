import type { Task } from '@shared/types';
import { isDirty, onWorkingModel, workingPathIn } from '@renderer/features/editor/browser';
import { onSelect, type StoreModule } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { workingRanges, type FileOwner } from './rangeTracker';

/** An active task and its folder: all of a task that decides whose a
 *  working file is. */
interface TaskFolder {
  taskId: string;
  path: string;
}

/** The active tasks' folders. An archived task's notes are not followed:
 *  nothing shows them. */
function activeFolders(tasksByProject: Record<string, readonly Task[]>): TaskFolder[] {
  return Object.values(tasksByProject).flatMap((tasks) =>
    tasks.flatMap((task) => (task.archivedAt ? [] : [{ taskId: task.id, path: task.path }])),
  );
}

const sameFolders = (a: readonly TaskFolder[], b: readonly TaskFolder[]) =>
  a.length === b.length && a.every((f, i) => f.taskId === b[i]!.taskId && f.path === b[i]!.path);

/** The tasks whose folder holds the working file at `uri` most closely
 *  (D100): a main-checkout task's folder holds the worktrees under it, but a
 *  file in one is that worktree's task's. Tasks working in the one folder
 *  all have it. */
function ownersIn(folders: readonly TaskFolder[], uri: string): FileOwner[] {
  let closest = -1;
  let owners: FileOwner[] = [];
  for (const { taskId, path } of folders) {
    const filePath = workingPathIn(path, uri);
    if (filePath === null) continue;
    const depth = path.replace(/[\\/]+$/, '').length;
    if (depth < closest) continue;
    if (depth > closest) [closest, owners] = [depth, []];
    owners.push({ taskId, filePath });
  }
  return owners;
}

/**
 * Tracks the working tree's comments on every working file's model, for as
 * long as the editor has it open (D99), for the tasks whose folder holds
 * the file (D100), following the task list as tasks come, go and move. Only
 * a change of the active tasks' folders is followed: the task list changes
 * far more often (token counts, status), and none of that moves a comment.
 * Browser-only (it follows Monaco's models), so it boots from `browser.ts`.
 */
export const commentRangesModule: StoreModule = {
  name: 'commentRanges',
  after: ['projects', 'comments'],
  init({ add }) {
    const folders = (s: ReturnType<typeof useProjects.getState>) => activeFolders(s.tasksByProject);
    let now = folders(useProjects.getState());
    const ranges = workingRanges({ ownersOf: (uri) => ownersIn(now, uri), isDirty });
    add(onWorkingModel(ranges));
    add(
      onSelect(
        useProjects,
        folders,
        (next) => {
          now = next;
          ranges.retask();
        },
        { equals: sameFolders },
      ),
    );
    add(ranges.dispose);
  },
};
