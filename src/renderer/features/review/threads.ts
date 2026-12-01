import type { PrReview, PrReviewThread } from '@shared/types';
import { lineSpan } from '@shared/lineRange';

/** The threads still open: what prompts, counts and the new-comment toast are about. */
export function unresolvedThreads(review: Pick<PrReview, 'threads'>): PrReviewThread[] {
  return review.threads.filter((t) => !t.resolved);
}

/** "path:start-end", with why there is no usable line when there isn't. */
export function threadLocation(t: PrReviewThread): string {
  if (t.line === null) return `${t.path} (${t.isOutdated ? 'outdated' : 'file'})`;
  const lines = lineSpan({ start: t.startLine || t.line, end: t.line });
  return `${t.path}:${lines}${t.side === 'LEFT' ? ' (removed line)' : ''}`;
}
