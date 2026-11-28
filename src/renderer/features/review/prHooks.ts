/**
 * The PR cache (`prStore`) as components read it. Reading a key holds it:
 * it is fetched if Dash has nothing fresh for it, and the poller's sweep
 * (`prSync`) keeps what is shown up to date.
 */
import type { PrRef, PrReview, RelevantPrs, Task } from '@shared/types';
import { useResource } from '@renderer/platform';
import { branchPrs, prReviews, taskRelevant, type BranchPrs, type PrTarget } from './prStore';
import { useReviewModes } from './reviewMode';

/** The PRs from the task's branch (`current`: the ones standing for it now); undefined until looked up. */
export function useBranchPrs(taskId: string | null): BranchPrs | undefined {
  return useResource(branchPrs, taskId).data;
}

/** A PR's review in a checkout, as last fetched; null until it has been. */
export function usePrReview(target: PrTarget | null): PrReview | null {
  return useResource(prReviews, target).data ?? null;
}

export interface TaskPrsView {
  /** The open PRs from and into the task's branch; null until first listed. */
  relevant: RelevantPrs | null;
  /** The PR the task is in review mode for; null in normal mode, undefined
   *  until main has said. */
  mode: PrRef | null | undefined;
  /** List again (the PRs view showing). */
  refresh: () => void;
}

/**
 * The task's relevant PRs and review mode, as main settles them (a mode whose
 * PR merged, closed or left the branch ends there). `prSync` lists them again
 * on a task switch, a branch change, a change in the branch's own PRs, and
 * when the review-mode PR's loaded state changes (D-R3a).
 */
export function useTaskPrs(task: Pick<Task, 'id'>): TaskPrsView {
  const taskId = task.id;
  const relevant = useResource(taskRelevant, taskId).data ?? null;
  const mode = useReviewModes((s) => s.modes[taskId]);
  return { relevant, mode, refresh: () => void taskRelevant.refresh(taskId) };
}
