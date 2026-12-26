/**
 * The PR cache (`prStore`) as components read it. Reading a key holds it:
 * it is fetched if Dash has nothing fresh for it, and the poller's sweep
 * (`prSync`) keeps what is shown up to date. Every reader names its project,
 * by itself or through its task.
 */
import { errorText } from '@renderer/lib';
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import type {
  ConnectionNeeded,
  PrDetails,
  PrRef,
  PrReview,
  RelevantPr,
  RelevantPrs,
} from '@shared/pr';
import type { Task } from '@shared/types';
import { groupProjectPrs, type ProjectPrGroups } from '@shared/projectPrs';
import { problemOf, useResource, type Problem, type ResourceState } from '@renderer/platform';
import { selectProjectHasGit, useProjects } from '@renderer/state/projects';
import {
  branchPrs,
  prDetails,
  projectPrList,
  prReviews,
  taskRelevant,
  type BranchPrs,
  type ProjectPrsListed,
  type PrTarget,
} from './prStore';
import { useReviewModes } from './reviewMode';
import { reviewKey, useReviewSession } from './reviewSession';

/**
 * Why a resource's last fetch failed, as text; null after a good one.
 * @internal Test seam: prHooks.test.ts checks the readers' rules without React.
 */
export function failure(state: Pick<ResourceState<unknown>, 'status' | 'error'>): string | null {
  if (state.status !== 'error') return null;
  return errorText(state.error);
}

/** The PRs from the task's branch (`current`: the ones standing for it now) and
 *  those linked to the task; undefined until looked up. */
export function useBranchPrs(taskId: string | null): BranchPrs | undefined {
  return useResource(branchPrs, taskId).data;
}

/** Whether the task's first PR lookup is still out; one that failed is not. */
export function useBranchPrsPending(taskId: string): boolean {
  const { status } = useResource(branchPrs, taskId);
  return status === 'idle' || status === 'loading';
}

/** A PR's review in a checkout, as last fetched; null until it has been. */
export function usePrReview(target: PrTarget | null): PrReview | null {
  return useResource(prReviews, target).data ?? null;
}

export interface TaskPrsView {
  /** The open PRs from and into the task's branch, and linked to the task; null until first listed. */
  relevant: RelevantPrs | null;
  /** The PR the task is in review mode for; null in normal mode, undefined
   *  until main has said. */
  mode: PrRef | null | undefined;
  refresh: () => void;
}

/**
 * The task's relevant PRs and review mode, as main settles them (a mode whose
 * PR merged, closed or left the branch ends there). `prSync` lists them again
 * on a task switch, a branch change, a change in the branch's own PRs, and
 * when the review-mode PR's loaded state changes.
 */
export function useTaskPrs(task: Pick<Task, 'id'>): TaskPrsView {
  const taskId = task.id;
  const relevant = useResource(taskRelevant, taskId).data ?? null;
  const mode = useReviewModes((s) => s.modes[taskId]);
  return { relevant, mode, refresh: () => void taskRelevant.refresh(taskId) };
}

const NO_MARKS: Record<string, string> = {};

export interface ReviewData {
  /** The PR's review as last fetched; null until the first fetch lands. */
  review: PrReview | null;
  /** The task's viewed marks on it: path → blob. */
  marks: Record<string, string>;
  /** Why the last fetch failed; null after a good one. */
  error: Problem | null;
}

/**
 * The target PR's review and the task's viewed marks. `prSync` fetches both
 * as the task enters review mode, and the review again every 60 s while Dash
 * is in front (catching up at once on the way back) and at once when the
 * task's PR lookup finds the PR's head moved past the loaded one (a push).
 * There is no manual refresh.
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
  return {
    review: state.data ?? null,
    marks,
    error: state.status === 'error' ? problemOf(state.error) : null,
  };
}

/** A project's open PRs as last listed (see `groupProjectPrs`). */
export interface ProjectPrListing {
  /** Newest first; null on a forge Dash has no provider for. */
  prs: RelevantPr[] | null;
  /** Why the latest listing failed, the PRs staying as listed before (none
   *  until one succeeds); null when it didn't. */
  error: string | null;
  /** Set, with no PRs, when the project's forge can't be asked for a reason the person can fix. */
  unreachable: ConnectionNeeded | null;
}

/**
 * A project's listing as its resource holds it: undefined until the first
 * answer, no PRs and the reason when the forge connection is missing or
 * refused, the PRs listed before (none until one succeeds) beside a failure.
 * @internal Test seam: prHooks.test.ts checks the readers' rules without React.
 */
export function projectPrListing(
  state: ResourceState<ProjectPrsListed>,
): ProjectPrListing | undefined {
  if (state.status === 'idle' || state.status === 'loading') return undefined;
  const error = failure(state);
  const data = state.data;
  if (data && 'unreachable' in data) return { prs: [], error, unreachable: data.unreachable };
  return { prs: data === undefined ? [] : data, error, unreachable: null };
}

/**
 * The project's open PRs, listed each time a view starts showing them, grouped by where you
 * stand (`groupProjectPrs`). `groups` is null until the first listing and on a forge Dash
 * has no provider for. A plain folder has no PRs: nothing is asked.
 */
export function useProjectPrList(projectId: string): {
  listing: ProjectPrListing | undefined;
  groups: ProjectPrGroups | null;
  reload: () => Promise<void>;
} {
  const tasks = useProjects((s) => s.tasksByProject[projectId]);
  const hasGit = useProjects((s) => selectProjectHasGit(s, projectId));
  const state = useResource(projectPrList, hasGit ? projectId : null);
  const listing = useMemo(() => projectPrListing(state), [state]);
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
    error: failure(state),
  };
}

/**
 * The details read so far of each of `prs`, by number, re-rendering as more
 * come: the PRs view's search reads their text. Reads only: each card's own
 * `usePrDetails` fetches them.
 */
export function useListedPrDetails(
  projectId: string,
  prs: readonly Pick<RelevantPr, 'number'>[],
): ReadonlyMap<number, PrDetails> {
  const last = useRef<readonly (PrDetails | undefined)[]>([]);
  const read = () => {
    const now = prs.map((pr) => prDetails.get({ projectId, number: pr.number }).data);
    const same = now.length === last.current.length && now.every((d, i) => d === last.current[i]);
    if (!same) last.current = now;
    return last.current;
  };
  const subscribe = useCallback((changed: () => void) => prDetails.watch(changed), []);
  const shown = useSyncExternalStore(subscribe, read);
  return useMemo(
    () =>
      new Map(
        prs.flatMap((pr, i) => {
          const details = shown[i];
          return details ? [[pr.number, details] as const] : [];
        }),
      ),
    [prs, shown],
  );
}
