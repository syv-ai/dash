import type { FileChange } from '@shared/git';
import type { ItemRow } from '@renderer/features/files';
import { stageAction, type StageAction } from './changeSections';
import { stageFiles, unstageFiles } from './actions';

/** Stage or unstage, in the checkout the row was read from. */
export const runStage = (cwd: string, { stage, paths }: StageAction) =>
  void (stage ? stageFiles(cwd, paths) : unstageFiles(cwd, paths));

/** Files' row act (⌘↵, as its Stage button): stage or unstage the row; null on one with nothing to stage. */
export const stageAct =
  (cwd: string, files: readonly FileChange[]) =>
  (row: ItemRow): (() => void) | null => {
    const action = stageAction(row, files);
    return action && (() => runStage(cwd, action));
  };
