import { useResource } from '@renderer/platform';
import type { CommitSummary } from '../types';
import { commitList } from './viewResources';

/** A PR's commits, base..head (both in the checkout), newest first. */
export interface PrCommitsRange {
  number: number;
  base: string;
  head: string;
}

const NONE: CommitSummary[] = [];
/** More than History's usual 50: a PR's commits are listed whole up to here. */
const PR_COMMITS_LIMIT = 250;

/** The commits of `range` at `cwd`; idle (none) without one. */
export function usePrCommits(
  cwd: string,
  range: PrCommitsRange | null,
): { commits: CommitSummary[]; loading: boolean } {
  const state = useResource(
    commitList,
    range ? { cwd, limit: PR_COMMITS_LIMIT, range: { base: range.base, head: range.head } } : null,
    { keepPrevious: true },
  );
  return { commits: state.data ?? NONE, loading: state.status === 'loading' };
}
