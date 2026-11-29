import { isDirty, onWorkingModel, workingPathIn } from '@renderer/features/editor/browser';
import { onSelect, type StoreModule } from '@renderer/platform';
import {
  activeTaskFolders,
  holdersOf,
  sameTaskFolders,
  useProjects,
} from '@renderer/state/projects';
import { workingRanges } from './rangeTracker';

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
    const folders = (s: ReturnType<typeof useProjects.getState>) =>
      activeTaskFolders(s.tasksByProject);
    let now = folders(useProjects.getState());
    const ranges = workingRanges({
      ownersOf: (uri) => holdersOf(now, (path) => workingPathIn(path, uri)),
      isDirty,
    });
    add(onWorkingModel(ranges));
    add(
      onSelect(
        useProjects,
        folders,
        (next) => {
          now = next;
          ranges.retask();
        },
        { equals: sameTaskFolders },
      ),
    );
    add(ranges.dispose);
  },
};
