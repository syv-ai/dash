/**
 * When the PR cache (`prStore`) is fetched again: the one poller and every
 * rule that refetches on a change. Started by the review boot module, so
 * there is one of each however many views show PRs, and each rule reads the
 * stores as it fires, never as they were when something mounted.
 *
 * The timer (`PR_POLL_MS`, resting while Dash is in the background and
 * catching up once on the way back):
 * - every tick: the active task's branch PRs;
 * - every `REVIEW_TICKS`: the review of the PR the active task is in review mode for;
 * - every `SWEEP_TICKS`: the branch PRs of every task a view shows (a resource
 *   refetches the keys that have subscribers: the sidebar's rows of expanded
 *   projects, a project page's cards) and marks the rest stale.
 *
 * On a change:
 * - the active task (or its folder): its branch PRs and relevant PRs;
 * - its HEAD moved (a commit, a pull, a push): its branch PRs, a burst folded
 *   into the lookup under way plus one after it;
 * - its branch, or its branch PRs' numbers and states: its relevant PRs;
 * - its review-mode PR: that PR's review and the task's viewed marks on it,
 *   and its relevant PRs again when the
 *   review's state changes (main ends a mode whose PR merged or closed);
 * - its branch PRs show the mode PR's head past the loaded one (a push): the
 *   review at once, once per head seen (D96).
 */
import type { PullRequestInfo, Task } from '@shared/types';
import { headMoved, useGit } from '@renderer/features/git';
import { clock, type Teardown } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { branchPrs, prReviews, reloadPrReview, taskRelevant, type PrTarget } from './prStore';
import { useReviewModes } from './reviewMode';
import { useReviewSession } from './reviewSession';
import { headMovedPast } from './unpushed';

/** How often the active task's PRs are looked up. */
export const PR_POLL_MS = 30_000;
/** The review-mode PR's review: every other tick (60 s, D8). */
export const REVIEW_TICKS = 2;
/** Every shown task's PRs: every tenth tick (5 min). */
export const SWEEP_TICKS = 10;

const activeTask = (): Task | null => selectActiveTask(useProjects.getState()) ?? null;

/** The review of the PR `task` is in review mode for, in its checkout; null in normal mode. */
function modeTarget(task: Task | null): PrTarget | null {
  const mode = task && useReviewModes.getState().modes[task.id];
  return task && mode ? { projectId: task.projectId, cwd: task.path, number: mode.number } : null;
}

const prStates = (prs: readonly PullRequestInfo[] | undefined): string =>
  (prs ?? []).map((p) => `${p.number}:${p.state}`).join();

export function installPrSync(): Teardown {
  const stops: Teardown[] = [];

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
      if (mine.again) redetect(taskId);
    };
    branchPrs.refresh(taskId).then(done, done);
  };

  // ── The one timer ──
  let ticks = 0;
  stops.push(
    clock.every(
      PR_POLL_MS,
      () => {
        ticks += 1;
        const task = activeTask();
        if (ticks % SWEEP_TICKS === 0) branchPrs.invalidate((taskId) => taskId !== task?.id);
        if (!task) return;
        void branchPrs.refresh(task.id);
        const target = ticks % REVIEW_TICKS === 0 ? modeTarget(task) : null;
        if (target) void reloadPrReview(target);
      },
      { pauseWhen: 'unfocused' },
    ),
  );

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
    const reviewing = target ? prReviews.id(target) : '';
    if (reviewing !== reviewed) {
      reviewed = reviewing;
      const pr = task && useReviewModes.getState().modes[task.id];
      if (!task || !target || !pr) return;
      void reloadPrReview(target);
      void useReviewSession.getState().loadViewed(task.id, pr.provider, pr.number);
    }
  };
  stops.push(useProjects.subscribe(follow), useReviewModes.subscribe(follow));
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
      const [was, now] = [prev.gitStatus, state.gitStatus];
      const sameFolder = state.gitStatusCwd === task.path && prev.gitStatusCwd === task.path;
      if (was && now && was !== now && sameFolder && headMoved(was, now)) redetect(task.id);
    }),
  );

  // ── What the cache learns ──
  /** Per review, the detected head it was last reloaded for. */
  const reloadedFor = new Map<string, string>();
  stops.push(
    branchPrs.watch((taskId, state, before) => {
      const task = activeTask();
      if (task?.id !== taskId || !state.data || state.data === before.data) return;
      if (prStates(state.data.current) !== prStates(before.data?.current)) {
        void taskRelevant.refresh(taskId);
      }
      const target = modeTarget(task);
      if (!target) return;
      const id = prReviews.id(target);
      const detected = state.data.current.find((p) => p.number === target.number)?.headSha;
      if (!headMovedPast(detected, prReviews.get(target).data?.head)) return;
      // A reload that still lands the old head (the forge lagging) doesn't
      // retry until the lookup moves again.
      if (!detected || reloadedFor.get(id) === detected) return;
      reloadedFor.set(id, detected);
      void reloadPrReview(target, { force: true });
    }),
    prReviews.watch((target, state, before) => {
      if (state.data?.state === before.data?.state) return;
      const task = activeTask();
      const mine = modeTarget(task);
      if (task && mine && prReviews.id(mine) === prReviews.id(target)) {
        void taskRelevant.refresh(task.id);
      }
    }),
  );

  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
