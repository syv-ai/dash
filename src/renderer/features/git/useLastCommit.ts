import type { EditorCommitListItem } from '@shared/editor';
import { useResource, type ShownState } from '@renderer/platform';
import { lastCommit } from './resources';

/** The checkout's newest commit (null: none yet), read again when HEAD moves (`gitModule`);
 *  nothing without git, and never another checkout's (`keepPrevious` off). */
export const useLastCommit = (
  cwd: string,
  hasGit: boolean,
): ShownState<EditorCommitListItem | null> => useResource(lastCommit, hasGit ? cwd : null);
