import { isDirty, onWorkingModel, workingPathIn } from '@renderer/features/editor/browser';
import type { StoreModule } from '@renderer/platform';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { workingRanges } from './rangeTracker';

/**
 * Tracks the working tree's comments on every working file's model, for as
 * long as the editor has it open (D99). Browser-only (it follows Monaco's
 * models), so it boots from `browser.ts`.
 */
export const commentRangesModule: StoreModule = {
  name: 'commentRanges',
  after: ['projects', 'comments'],
  init({ add }) {
    add(
      onWorkingModel(
        workingRanges({
          fileIn(taskId, uri) {
            const folder = selectTaskById(useProjects.getState(), taskId)?.path;
            return folder ? workingPathIn(folder, uri) : null;
          },
          isDirty,
        }),
      ),
    );
  },
};
