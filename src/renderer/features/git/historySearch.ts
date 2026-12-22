import type { CommitMatch, CommitSearch } from '@shared/search';
import type { CommitSummary } from '@renderer/features/editor';
import { plural } from '@renderer/lib';
import { searchFailure, type SearchState } from '@renderer/platform';
import type { SearchFailure } from '@renderer/ui/blocks';

/** A commit History lists while searching, with where it matched. */
export type MatchedCommit = CommitSummary & { matched: readonly CommitMatch[] };

/** How a search of the history stands: a count only once all it searched has answered. */
export type HistorySearchOutcome =
  | { kind: 'failed'; failure: SearchFailure }
  | { kind: 'searching'; what: 'commits' | 'changes' }
  /** The search of changes gave up, so what is listed may not be all. */
  | { kind: 'stopped' }
  | { kind: 'listed'; count: number };

export interface HistorySearch {
  commits: MatchedCommit[];
  /** The PR row matches. */
  pr: boolean;
  outcome: HistorySearchOutcome;
}

const holds = (text: string, q: string) => text.toLowerCase().includes(q);

/** Where a commit History has loaded matches `q` (lowercased), by what it shows. */
function localMatches(commit: CommitSummary, q: string): CommitMatch[] {
  const matched: CommitMatch[] = [];
  if (holds(commit.subject, q) || holds(commit.body, q)) matched.push('message');
  if (holds(commit.authorName, q)) matched.push('author');
  if (commit.hash.toLowerCase().startsWith(q)) matched.push('sha');
  return matched;
}

/**
 * What History shows for a query: the commits it has loaded that match, at
 * once, joined by what main found in the rest of the history once it answers,
 * each commit once with every way it matched, newest first; whether the PR
 * row matches by its title or number; and how main's searches stand.
 */
export function historySearch({
  query,
  commits,
  pr,
  log,
  changes,
}: {
  query: string;
  commits: readonly CommitSummary[];
  pr: { number: number; title: string } | null;
  /** Main's search of messages, authors and shas. A placeholder answers an
   *  earlier query, so only what still matches locally is kept. */
  log: SearchState<CommitSearch>;
  /** Main's search of the diffs, slower and asked apart. */
  changes: SearchState<CommitSearch>;
}): HistorySearch {
  const q = query.trim().toLowerCase();
  const byHash = new Map<string, MatchedCommit>();
  for (const commit of commits) {
    const matched = localMatches(commit, q);
    if (matched.length > 0) byHash.set(commit.hash, { ...commit, matched });
  }
  const hits = [log, changes].flatMap(({ data, placeholder }) =>
    (data?.commits ?? []).flatMap((hit): MatchedCommit[] => {
      if (!placeholder) return [hit];
      const matched = localMatches(hit, q);
      return matched.length > 0 ? [{ ...hit, matched }] : [];
    }),
  );
  for (const hit of hits) {
    const had = byHash.get(hit.hash);
    byHash.set(
      hit.hash,
      had ? { ...had, matched: [...new Set([...had.matched, ...hit.matched])] } : hit,
    );
  }
  return {
    commits: [...byHash.values()].sort((a, b) => b.authorDate - a.authorDate),
    pr: !!pr && (holds(pr.title, q) || holds(`#${pr.number}`, q)),
    outcome: outcomeOf(log, changes, byHash.size),
  };
}

function outcomeOf(
  log: SearchState<CommitSearch>,
  changes: SearchState<CommitSearch>,
  count: number,
): HistorySearchOutcome {
  const failure = searchFailure(log, 'commits') ?? searchFailure(changes, 'changes');
  if (failure) return { kind: 'failed', failure };
  if (log.busy) return { kind: 'searching', what: 'commits' };
  if (changes.busy) return { kind: 'searching', what: 'changes' };
  if (changes.data?.stopped) return { kind: 'stopped' };
  return { kind: 'listed', count };
}

/** What the search box says beside the query; nothing for a search that failed or gave up, whose list says so. */
export function describeHistorySearch(outcome: HistorySearchOutcome): string | undefined {
  switch (outcome.kind) {
    case 'failed':
    case 'stopped':
      return undefined;
    case 'searching':
      return outcome.what === 'changes' ? 'Searching changes…' : 'Searching…';
    case 'listed':
      return plural(outcome.count, 'commit');
  }
}

/** What History's list ends with under a search: why it failed, or the line that
 *  says it gave up or found nothing (`listed`: any row shows, the PR's included). */
export function historySearchNote(
  outcome: HistorySearchOutcome,
  listed: boolean,
): { failed: SearchFailure | null; empty: string | false } {
  switch (outcome.kind) {
    case 'failed':
      return { failed: outcome.failure, empty: false };
    case 'stopped':
      return { failed: null, empty: 'Search of changes stopped: too slow' };
    case 'searching':
      return { failed: null, empty: false };
    case 'listed':
      return { failed: null, empty: !listed && 'No commits match' };
  }
}

/** Why a commit is listed, where its row doesn't show it: null when its subject holds the query. */
export function matchReason(
  commit: CommitSummary & { matched?: readonly CommitMatch[] },
  query: string,
): string | null {
  const q = query.trim().toLowerCase();
  const matched = commit.matched ?? [];
  if (holds(commit.subject, q) || matched.includes('sha')) return null;
  if (matched.includes('message')) return 'in message';
  if (matched.includes('author')) return 'author';
  if (matched.includes('changes')) return 'in changes';
  return null;
}
