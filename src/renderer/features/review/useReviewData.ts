import { useEffect } from 'react';
import type { PrRef, PrReview } from '@shared/types';
import { useResource } from '@renderer/platform';
import { reviewKey, usePrReviews } from './prReviewStore';
import { prReviews } from './prStore';

const NO_MARKS: Record<string, string> = {};

export interface ReviewData {
  /** The PR's review as last fetched; null until the first fetch lands. */
  review: PrReview | null;
  /** The task's viewed marks on it: path → blob. */
  marks: Record<string, string>;
  /** Why the last fetch failed; null after a good one. */
  error: string | null;
}

/**
 * The target PR's review and the task's viewed marks. `prSync` fetches the
 * review as the task enters review mode, every 60 s while Dash is in front
 * (catching up at once on the way back), and at once when the task's PR
 * lookup finds the PR's head moved past the loaded one (a push, D96). There
 * is no manual refresh.
 */
export function useReviewData({
  taskId,
  projectId,
  cwd,
  target,
}: {
  taskId: string;
  projectId: string;
  cwd: string;
  target: PrRef;
}): ReviewData {
  const { provider, number } = target;
  const state = useResource(prReviews, { projectId, cwd, number });
  const marks = usePrReviews((s) => s.viewed[reviewKey(taskId, provider, number)] ?? NO_MARKS);
  useEffect(() => {
    void usePrReviews.getState().loadViewed(taskId, provider, number);
  }, [taskId, provider, number]);
  const error =
    state.status !== 'error'
      ? null
      : state.error instanceof Error
        ? state.error.message
        : String(state.error);
  return { review: state.data ?? null, marks, error };
}
