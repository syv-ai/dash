import type { EditorCommitListItem } from '@shared/editor';
import { useResource } from '@renderer/platform';
import { lastCommit } from './resources';

/** The checkout's newest commit, read again when HEAD moves (`gitModule`);
 *  none without git, and never another checkout's (`keepPrevious` off). */
export function useLastCommit(cwd: string, hasGit: boolean): EditorCommitListItem | null {
  return useResource(lastCommit, hasGit ? cwd : null).data ?? null;
}
