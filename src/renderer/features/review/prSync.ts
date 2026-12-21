/**
 * When the PR cache (`prStore`) is fetched again: the one poller and every rule that
 * refetches on a change. Started by the review boot module, so there is one of each however
 * many views show PRs; each rule reads the stores as it fires, never as they were when
 * something mounted.
 *
 * The timers, each resting while Dash is in the background and catching up
 * once on the way back, on its own:
 * - every `PR_POLL_MS`: the active task's branch PRs;
 * - every `REVIEW_POLL_MS`: the review of the PR the active task is in review
 *   mode for, and at once whenever the window regains focus (back from
 *   reading a reply on the forge);
 * - every `SWEEP_MS`: the branch PRs of every task a view shows (a resource
 *   refetches the keys that have subscribers: the sidebar's rows of expanded
 *   projects, a project page's cards) and marks the rest stale.
 *
 * On a change:
 * - the active task (or its folder): its branch PRs and relevant PRs;
 * - its HEAD moved (a commit, a pull, a push): its branch PRs, a burst folded
 *   into the lookup under way plus one after it;
 * - its branch, or its branch PRs' numbers and states: its relevant PRs;
 * - its review-mode PR: that PR's review and the task's viewed marks and
 *   summary on it (asked for again with the review's poll until they load),
 *   and its relevant PRs again when the review's state changes (main ends a mode whose PR merged or closed);
 * - its branch PRs show the mode PR's head past the loaded one (a push): the
 *   review at once, once per head seen (else a push lingers until the next poll).
 */
import type { PullRequestInfo } from '@shared/pr';
import type { BranchPrs } from './prDetectionTargets';
import type { Task } from '@shared/types';
import { gitStatus, headMoved, useGit } from '@renderer/features/git';
import { clock, type Teardown } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import {
  BRANCH_PRS_FRESH_MS,
  branchPrs,
  prReviews,
  reloadPrReview,
  taskRelevant,
  type PrTarget,
} from './prStore';
import { useReviewModes } from './reviewMode';
import { useReviewSession } from './reviewSession';

/** How often the active task's PRs are looked up. */
export const PR_POLL_MS = 30_000;
/** How often the review-mode PR's review is reloaded while it shows. */
export const REVIEW_POLL_MS = 60_000;
/** How often every shown task's PRs are: as old as a shown one may get. */
const SWEEP_MS = BRANCH_PRS_FRESH_MS;

/**
 * Whether the PR's head as last detected for the task (its badge's lookup,
 * refetched as HEAD moves) has moved past the head the review was loaded
 * at: a push landed, so the review should reload now rather than at its next
 * 60 s refresh. Not while either is unknown.
 * @internal Test seam: prSync.test.ts checks it alone.
 */
export const headMovedPast = (
  detected: string | undefined,
  loaded: string | null | undefined,
): boolean => !!detected && !!loaded && detected !== loaded;

const activeTask = (): Task | null => selectActiveTask(useProjects.getState()) ?? null;

/** The review of the PR `task` is in review mode for, in its checkout; null in normal mode. */
function modeTarget(task: Task | null): PrTarget | null {
  const mode = task && useReviewModes.getState().modes[task.id];
  return task && mode ? { projectId: task.projectId, cwd: task.path, number: mode.number } : null;
}

const prStates = (prs: readonly PullRequestInfo[] | undefined): string =>
  (prs ?? []).map((p) => `${p.number}:${p.state}`).join();

/** The PRs a task's review mode can be on: its branch's current ones, and
 *  every one linked to it. */
const standing = (prs: BranchPrs | undefined): PullRequestInfo[] =>
  prs ? [...prs.current, ...prs.linked] : [];

export function installPrSync(): Teardown {
  const stops: Teardown[] = [];
  let stopped = false;

  /** Per task with a lookup under way from a HEAD move: whether another is owed. */
  const redetecting = new Map<string, { again: boolean }>();
  const redetect = (taskId: string): void => {
    const under = redetecting.get(taskId);
    if (under) {
      under.again = true;
      return;
    }
    const mine = { again: false };
    redetecting.set(taskId, mine);
    const done = () => {
      redetecting.delete(taskId);
      if (mine.again && !stopped) redetect(taskId);
    };
    branchPrs.refresh(taskId).then(done, done);
  };

  /** The task's own share of its review of the PR: the files it marked
   *  viewed, and its summary. `only: 'missing'` asks again for what a failed
   *  load left out, and keeps what landed. */
  const loadSession = (task: Task, only?: 'missing'): void => {
    const pr = useReviewModes.getState().modes[task.id];
    if (!pr) return;
    const session = useReviewSession.getState();
    if (only) {
      session.loadMissing(task.id, pr.provider, pr.number);
      return;
    }
    void session.loadViewed(task.id, pr.provider, pr.number);
    void session.loadReview(task.id, pr.provider, pr.number);
  };

  const reloadReview = (): void => {
    const task = activeTask();
    const target = modeTarget(task);
    if (!task || !target) return;
    void reloadPrReview(target);
    loadSession(task, 'missing');
  };

  // ── The timers: each catches up on its own ──
  const every = (periodMs: number, fn: () => void): void => {
    stops.push(clock.every(periodMs, fn, { pauseWhen: 'unfocused' }));
  };
  every(PR_POLL_MS, () => {
    const task = activeTask();
    if (task) void branchPrs.refresh(task.id);
  });
  every(REVIEW_POLL_MS, reloadReview);
  every(SWEEP_MS, () => {
    const active = activeTask()?.id;
    branchPrs.invalidate((taskId) => taskId !== active);
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', reloadReview);
    stops.push(() => window.removeEventListener('focus', reloadReview));
  }

  // ── The active task, and the PR it reviews ──
  let shown = '';
  let reviewed = '';
  const follow = (): void => {
    const task = activeTask();
    const now = task ? `${task.id}\0${task.path}` : '';
    if (now !== shown) {
      shown = now;
      if (task) {
        void branchPrs.refresh(task.id);
        void taskRelevant.refresh(task.id);
      }
    }
    const target = modeTarget(task);
    // By task too: two tasks in one folder reviewing one PR each have their
    // own marks and summary.
    const reviewing = task && target ? `${task.id}\0${prReviews.id(target)}` : '';
    if (reviewing !== reviewed) {
      reviewed = reviewing;
      if (!task || !target) return;
      void reloadPrReview(target);
      loadSession(task);
    }
  };
  stops.push(
    useProjects.subscribe(follow),
    useReviewModes.subscribe(follow),
    // A mode a failed save left unknown: the task's listing carries main's.
    useReviewModes.getState().askWith((taskId) => void taskRelevant.refresh(taskId)),
  );
  follow();

  // ── Its checkout ──
  stops.push(
    useGit.subscribe((state, prev) => {
      const task = activeTask();
      if (!task) return;
      // The branch as `useTaskBranch` reads it: the first read of the one the
      // task was created on is no change.
      const branch = (of: typeof state) => of.branchByTask[task.id] ?? task.branch;
      if (branch(state) !== branch(prev)) void taskRelevant.refresh(task.id);
    }),
    // Its own checkout's statuses, one after the next: HEAD moving there.
    gitStatus.watch((cwd, { data: now }, { data: was }) => {
      const task = activeTask();
      if (task?.path !== cwd) return;
      if (was && now && was !== now && headMoved(was, now)) redetect(task.id);
    }),
  );

  // ── What the cache learns ──
  /** Per review, the detected head it was last reloaded for. */
  const reloadedFor = new Map<string, string>();
  stops.push(
    branchPrs.watch((taskId, state, before) => {
      const task = activeTask();
      if (task?.id !== taskId || !state.data || state.data === before.data) return;
      if (prStates(standing(state.data)) !== prStates(standing(before.data))) {
        void taskRelevant.refresh(taskId);
      }
      const target = modeTarget(task);
      if (!target) return;
      const id = prReviews.id(target);
      const detected = standing(state.data).find((p) => p.number === target.number)?.headSha;
      if (!headMovedPast(detected, prReviews.get(target).data?.head)) return;
      // A reload that still lands the old head (the forge lagging) doesn't
      // retry until the lookup moves again.
      if (!detected || reloadedFor.get(id) === detected) return;
      reloadedFor.set(id, detected);
      void reloadPrReview(target, { force: true });
    }),
    prReviews.watch((target, state, before) => {
      const [now, was] = [state.data, before.data];
      if (now === was) return;
      const task = activeTask();
      const mine = modeTarget(task);
      if (!task || !mine || prReviews.id(mine) !== prReviews.id(target)) return;
      // Loaded, or pushed to: the editor follows the PR to its range now.
      if (now && (now.base !== was?.base || now.head !== was?.head)) {
        useReviewModes.getState().headMoved(task.id, { base: now.base, head: now.head });
      }
      if (now?.state !== was?.state) void taskRelevant.refresh(task.id);
    }),
  );

  return () => {
    stopped = true;
    redetecting.clear();
    for (const stop of stops.reverse()) stop();
  };
}
