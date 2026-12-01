import { useResource } from '@renderer/platform';
import type { CommitSummary } from '../types';
import { commitList } from './viewResources';

/** A range's ends, base..head, both in the checkout. */
export interface CommitRange {
  base: string;
  head: string;
}

const NONE: CommitSummary[] = [];
/** More than History's usual 50: a range (a PR's) is listed whole up to here. */
const RANGE_COMMITS_LIMIT = 250;

/** The commits of `range` at `cwd`, newest first; idle (none) without one. */
export function useRangeCommits(
  cwd: string,
  range: CommitRange | null,
): { commits: CommitSummary[]; loading: boolean } {
  const state = useResource(
    commitList,
    range
      ? { cwd, limit: RANGE_COMMITS_LIMIT, range: { base: range.base, head: range.head } }
      : null,
    { keepPrevious: true },
  );
  return { commits: state.data ?? NONE, loading: state.status === 'loading' };
}
