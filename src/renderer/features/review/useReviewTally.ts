import { useMemo } from 'react';
import { prScope } from '@shared/prScope';
import type { PrReview } from '@shared/types';
import { useCommentsStore } from '@renderer/features/comments';
import { reviewComments, reviewTally } from './outline';

/** Review mode's counts for the task (`reviewTally`); null until the PR's review loads. */
export function useReviewTally(
  taskId: string,
  review: PrReview | null,
): { threads: number; notes: number } | null {
  const byFile = useCommentsStore((s) => (s.taskId === taskId && !s.disabled ? s.byFile : null));
  return useMemo(() => {
    if (!review) return null;
    const own = byFile ?? {};
    const scope = prScope(review.provider, review.number);
    return reviewTally(review.threads, reviewComments(own, scope), own);
  }, [review, byFile]);
}
