import type { CommitMatch, CommitSearch } from '@shared/search';
import type { CommitSummary } from '@renderer/features/editor';

/** A commit History lists while searching, with where it matched. */
export type MatchedCommit = CommitSummary & { matched: readonly CommitMatch[] };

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
 * History's rows for a query: the commits it has loaded that match, at once,
 * joined by what main found in the rest of the history once it answers, each
 * commit once with every way it matched, newest first; and whether the PR
 * row matches by its title or number.
 */
export function historySearchRows({
  query,
  commits,
  pr,
  found,
}: {
  query: string;
  commits: readonly CommitSummary[];
  pr: { number: number; title: string } | null;
  /** What main found, each search's answer once it has one; a placeholder
   *  answers an earlier query, so only what still matches locally is kept. */
  found: readonly { data: CommitSearch | undefined; placeholder: boolean }[];
}): { commits: MatchedCommit[]; pr: boolean } {
  const q = query.trim().toLowerCase();
  const byHash = new Map<string, MatchedCommit>();
  for (const commit of commits) {
    const matched = localMatches(commit, q);
    if (matched.length > 0) byHash.set(commit.hash, { ...commit, matched });
  }
  const hits = found.flatMap(({ data, placeholder }) =>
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
  };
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
