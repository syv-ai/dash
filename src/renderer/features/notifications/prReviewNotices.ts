import type { PrReview, PrReviewComment, PrReviewThread } from '@shared/pr';

/** Per task, the PR last looked at and the ids of its review comments seen so far. */
export interface SeenReview {
  pr: number;
  ids: string[];
}

/**
 * Of `open`'s unresolved threads, those with someone else's comments not in
 * `seen`, and what to remember next. The first look at a PR only records, so
 * an old PR doesn't announce its history; ids are only added, so a reopened
 * thread stays quiet. The person's own comments are remembered, never
 * announced: they include replies the task's agent posted as them.
 */
export function newReviewComments(
  seen: SeenReview | undefined,
  review: PrReview,
  open: readonly PrReviewThread[],
): { threads: PrReviewThread[]; count: number; next: SeenReview } {
  const ids = open.flatMap((t) => t.comments.map((c) => c.id));
  if (!seen || seen.pr !== review.number) {
    return { threads: [], count: 0, next: { pr: review.number, ids } };
  }
  const known = new Set(seen.ids);
  const isNew = (c: PrReviewComment) => !c.byViewer && !known.has(c.id);
  const threads = open.filter((t) => t.comments.some(isNew));
  const count = open.flatMap((t) => t.comments).filter(isNew).length;
  return { threads, count, next: { pr: review.number, ids: [...new Set([...seen.ids, ...ids])] } };
}
