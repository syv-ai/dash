import type { PrDetails, PullRequest } from '@shared/pr';
import { matchRanges, plural, snippetAround, type MatchRange, type Snippet } from '@renderer/lib';

/** Where a PR matched a search: its title's marks, and a line saying where else, if not there. */
export interface PrSearchMatch {
  title: MatchRange[];
  /** What the card adds where the title doesn't hold the query ("in a comment by ada"). */
  where: { label: string; snippet: Snippet } | null;
}

/**
 * Whether `pr` holds `query` and where, read in the order a card shows it:
 * its title and number, author and branches from the listing, then (once
 * read) its description, its conversation and threads, and the files its
 * threads are on. Null when nothing holds it.
 */
export function prSearchMatch(
  pr: Pick<PullRequest, 'number' | 'title' | 'author' | 'headRefName' | 'baseRefName'>,
  details: Pick<PrDetails, 'body' | 'conversation' | 'threads'> | null,
  query: string,
): PrSearchMatch | null {
  const title = matchRanges(pr.title, query);
  const holds = (text: string) => matchRanges(text, query).length > 0;
  if (title.length > 0 || holds(`#${pr.number}`)) return { title, where: null };
  const where = (label: string, text: string) => ({
    title,
    where: { label, snippet: snippetAround(text, query) },
  });
  if (holds(pr.author)) return where('author', pr.author);
  for (const branch of [pr.headRefName, pr.baseRefName])
    if (holds(branch)) return where('branch', branch);
  if (!details) return null;
  if (holds(details.body)) return where('in description', details.body);
  const comments = [...details.conversation, ...details.threads.flatMap((t) => t.comments)];
  const comment = comments.find((c) => holds(c.body));
  if (comment) return where(`in a comment by ${comment.author}`, comment.body);
  const thread = details.threads.find((t) => holds(t.path));
  if (thread) return where('in file', thread.path);
  return null;
}

/**
 * The count beside the PRs' search box: how many match, and how many PRs'
 * description and comments aren't searched yet, their details still being
 * read (or unreadable).
 */
export function prSearchCount(matches: number, unread: number): string {
  const count = plural(matches, 'pull request');
  return unread > 0 ? `${count} · ${unread} not read yet` : count;
}
