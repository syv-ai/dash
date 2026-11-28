import type { CommitLinks } from '@shared/types';
import { useResource } from '@renderer/platform';
import { commitLinks } from './resources';

const NONE: CommitLinks = { commitUrl: null, authorUrl: null };

/** A commit's forge links (its page once pushed, its author's profile where
 *  the forge knows it), read once `enabled` (a card opened). Never another
 *  commit's (`keepPrevious` off): a link is followed. */
export function useCommitLinks(cwd: string, hash: string, enabled: boolean): CommitLinks {
  return useResource(commitLinks, enabled && hash ? { cwd, hash } : null).data ?? NONE;
}
