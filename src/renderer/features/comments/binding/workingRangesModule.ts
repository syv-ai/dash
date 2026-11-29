import { isDirty, onWorkingModel, workingPathIn } from '@renderer/features/editor/browser';
import { onSelect, type StoreModule } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { workingRanges, type FileOwner } from './rangeTracker';

/** The active tasks whose folder holds the working file at `uri` (D100).
 *  An archived task's notes are not followed: nothing shows them. */
function ownersOf(uri: string): FileOwner[] {
  const owners: FileOwner[] = [];
  for (const tasks of Object.values(useProjects.getState().tasksByProject)) {
    for (const task of tasks) {
      if (task.archivedAt) continue;
      const filePath = workingPathIn(task.path, uri);
      if (filePath) owners.push({ taskId: task.id, filePath });
    }
  }
  return owners;
}

/**
 * Tracks the working tree's comments on every working file's model, for as
 * long as the editor has it open (D99), for every task whose folder holds
 * the file (D100), following the task list as tasks come, go and move.
 * Browser-only (it follows Monaco's models), so it boots from `browser.ts`.
 */
export const commentRangesModule: StoreModule = {
  name: 'commentRanges',
  after: ['projects', 'comments'],
  init({ add }) {
    const ranges = workingRanges({ ownersOf, isDirty });
    add(onWorkingModel(ranges));
    add(onSelect(useProjects, (s) => s.tasksByProject, ranges.retask));
    add(ranges.dispose);
  },
};
