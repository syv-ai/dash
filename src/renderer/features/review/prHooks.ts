/**
 * The PR cache (`prStore`) as components read it. Reading a key holds it:
 * it is fetched if Dash has nothing fresh for it, and the poller's sweep
 * (`prSync`) keeps what is shown up to date. Every reader names its project,
 * by itself or through its task.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { PrDetails, PrRef, PrReview, RelevantPr, RelevantPrs, Task } from '@shared/types';
import { groupProjectPrs, type ProjectPrGroups } from '@shared/projectPrs';
import { useResource } from '@renderer/platform';
import { selectProjectHasGit, useProjects } from '@renderer/state/projects';
import {
  branchPrs,
  prDetails,
  projectPrList,
  heldPrReview,
  prReviews,
  taskRelevant,
  type BranchPrs,
  type PrTarget,
} from './prStore';
import { useReviewModes } from './reviewMode';
import { reviewKey, useReviewSession } from './reviewSession';

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The PRs from the task's branch (`current`: the ones standing for it now); undefined until looked up. */
export function useBranchPrs(taskId: string | null): BranchPrs | undefined {
  return useResource(branchPrs, taskId).data;
}

/** A PR's review in a checkout, as last fetched; null until it has been. */
export function usePrReview(target: PrTarget | null): PrReview | null {
  return useResource(prReviews, target).data ?? null;
}

let reviewsVersion = 0;
/** Hears a review's data change, not its status (a reload under way, or one that failed). */
const subscribeToReviews = (listener: () => void) =>
  prReviews.watch((_target, state, before) => {
    if (state.data === before.data) return;
    reviewsVersion += 1;
    listener();
  });

/**
 * Every review Dash holds, for a reader that picks its PR later (the editor's
 * workspace): `of` reads one, and the returned object is a new one whenever
 * any review changes. It holds no PR, so it fetches nothing.
 */
export function usePrReviewsOf(): {
  of: (projectId: string, cwd: string, pr: PrRef) => PrReview | null;
} {
  const version = useSyncExternalStore(subscribeToReviews, () => reviewsVersion);
  return useMemo(
    () => ({
      of: (projectId: string, cwd: string, pr: PrRef) =>
        heldPrReview({ projectId, cwd, number: pr.number }),
    }),
    // A new object per change is the point: the reader recomputes on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version],
  );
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

/** The review of the PR the task is in review mode for; null in normal mode or until it has loaded. */
export function useModeReview(task: Pick<Task, 'id' | 'projectId' | 'path'>): PrReview | null {
  const mode = useReviewModes((s) => s.modes[task.id]);
  const number = mode?.number;
  const target = useMemo(
    () => (number === undefined ? null : { projectId: task.projectId, cwd: task.path, number }),
    [task.projectId, task.path, number],
  );
  return usePrReview(target);
}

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
 * The target PR's review and the task's viewed marks. `prSync` fetches both
 * as the task enters review mode, and the review again every 60 s while Dash
 * is in front (catching up at once on the way back) and at once when the
 * task's PR lookup finds the PR's head moved past the loaded one (a push,
 * D96). There is no manual refresh.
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
  const marks = useReviewSession((s) => s.viewed[reviewKey(taskId, provider, number)] ?? NO_MARKS);
  const error = state.status === 'error' ? errorText(state.error) : null;
  return { review: state.data ?? null, marks, error };
}

/** A project's open PRs as last listed (see `groupProjectPrs`). */
export interface ProjectPrListing {
  /** Newest first; null on a forge Dash has no provider for. */
  prs: RelevantPr[] | null;
  /** Why the latest listing failed, the PRs staying as listed before (none
   *  until one succeeds); null when it didn't. */
  error: string | null;
}

/**
 * The project's open PRs, listed each time a view starts showing them,
 * grouped by where you stand on them, each with the task on its head branch
 * (see `groupProjectPrs`). `listing` is undefined until the first listing
 * settles; `groups` is null until then and on a forge Dash has no provider
 * for (`listing.prs` null); `reload` lists them again. A plain folder
 * (`selectProjectHasGit`) has no PRs: nothing is asked.
 */
export function useProjectPrList(projectId: string): {
  listing: ProjectPrListing | undefined;
  groups: ProjectPrGroups | null;
  reload: () => Promise<void>;
} {
  const tasks = useProjects((s) => s.tasksByProject[projectId]);
  const hasGit = useProjects((s) => selectProjectHasGit(s, projectId));
  const state = useResource(projectPrList, hasGit ? projectId : null);
  const listing = useMemo<ProjectPrListing | undefined>(() => {
    if (state.status === 'idle' || state.status === 'loading') return undefined;
    return {
      prs: state.data === undefined ? [] : state.data,
      error: state.status === 'error' ? errorText(state.error) : null,
    };
  }, [state]);
  const groups = useMemo(
    () => (listing?.prs ? groupProjectPrs(listing.prs, tasks ?? []) : null),
    [listing, tasks],
  );
  const reload = useCallback(
    () =>
      projectPrList.refresh(projectId).then(
        () => undefined,
        () => undefined,
      ),
    [projectId],
  );
  return { listing, groups, reload };
}

/**
 * A listed PR's details (forge only, no git) while `pr` is given, as when its
 * row is expanded. The cache fetches them again once a listing moves the
 * PR's `updatedAt`. `details` are the last fetched, kept through a failed
 * fetch, which `error` then names.
 */
export function usePrDetails(
  projectId: string,
  pr: Pick<RelevantPr, 'number'> | null,
): { details: PrDetails | null; error: string | null } {
  const state = useResource(prDetails, pr ? { projectId, number: pr.number } : null);
  return {
    details: state.data ?? null,
    error: state.status === 'error' ? errorText(state.error) : null,
  };
}
