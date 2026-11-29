import type { PrReview, PrReviewThread } from '@shared/types';

/** Per task, the PR last looked at and the ids of its review comments seen so far. */
export interface SeenReview {
  pr: number;
  ids: string[];
}

/**
 * Of `open`'s unresolved threads, those with comments not in `seen`, and what
 * to remember next. The first look at a PR only records, so an old PR doesn't
 * announce its history; ids are only added, so a reopened thread stays quiet.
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
  const threads = open.filter((t) => t.comments.some((c) => !known.has(c.id)));
  const count = ids.filter((id) => !known.has(id)).length;
  return { threads, count, next: { pr: review.number, ids: [...new Set([...seen.ids, ...ids])] } };
}
