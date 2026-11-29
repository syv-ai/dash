import { useCallback } from 'react';
import type { PrProvider, PrReviewSummary } from '@shared/types';
import { reviewKey, useReviewSession } from '../reviewSession';

export interface TaskReviewState {
  /** The review's draft summary, its PR-level comment; null when there is none. */
  summary: PrReviewSummary | null;
  /** The person's edit: shown at once, saved once they stop typing. */
  setSummary: (body: string) => void;
}

/** A task's review of a PR: `prSync` loads it on entering review mode; an agent's summaries
 *  arrive through the store's change-event refresh. Inert without a task or a PR. */
export function useTaskReview(
  taskId: string | null,
  pr: { provider: PrProvider; number: number } | null,
): TaskReviewState {
  const provider = pr?.provider;
  const number = pr?.number;
  const key =
    taskId && provider && number !== undefined ? reviewKey(taskId, provider, number) : null;
  const summary = useReviewSession((s) => (key ? (s.summaries[key] ?? null) : null));

  const setSummary = useCallback(
    (body: string) => {
      if (taskId && provider && number !== undefined)
        useReviewSession.getState().setSummary(taskId, provider, number, body);
    },
    [taskId, provider, number],
  );
  return { summary, setSummary };
}
