/**
 * What the diff's right side is in the active task's review mode (see
 * `reviewCheckout`), derived in the store from what decides it: the task's
 * git status and branch, unsaved edits under its checkout, the review of its
 * mode's PR, and the checkout measured against that PR's head (again each
 * time HEAD moves; the last measure stands until the next is in). Out of
 * review mode, or until its PR has loaded: not live.
 */
import { create } from 'zustand';
import type { Task } from '@shared/types';
import { gitStatus, useGit } from '@renderer/features/git';
import type { Teardown, Unsubscribe } from '@renderer/platform';
import {
  activeTaskFolders,
  holdersOf,
  selectActiveTask,
  selectProjectHasGit,
  useProjects,
} from '@renderer/state/projects';
import {
  checkoutNotice,
  measureFor,
  nextLiveAt,
  reviewCheckout,
  type CheckoutFacts,
  type ReviewCheckout,
} from './checkout';
import { prCheckouts, prReviews, type CheckoutTarget } from './prStore';
import { useReviewModes } from './reviewMode';

/** The editor's unsaved edits, as far as the checkout cares: its port here. */
export interface UnsavedEdits {
  /** Any unsaved edit in a file whose working uri passes `where`. */
  any(where: (uri: string) => boolean): boolean;
  /** The path of the file at `uri` inside `dir`; null outside it. */
  pathIn(dir: string, uri: string): string | null;
  /** Hear of any file's unsaved state changing. */
  subscribe(listener: () => void): Unsubscribe;
}

const NOT_LIVE: ReviewCheckout = { live: false, differences: [] };

interface LiveCheckoutState {
  /** The task `checkout` is of: the active one, as of the last change. */
  taskId: string | null;
  checkout: ReviewCheckout;
}

export const useLiveCheckout = create<LiveCheckoutState>(() => ({
  taskId: null,
  checkout: NOT_LIVE,
}));

/** The task's review checkout and the notice saying how it differs from the PR. */
export function useReviewCheckout(
  task: Pick<Task, 'id'>,
): ReviewCheckout & { notice: string | null } {
  const checkout = useLiveCheckout((s) => (s.taskId === task.id ? s.checkout : NOT_LIVE));
  return { ...checkout, notice: checkoutNotice(checkout.differences) };
}

const sameCheckout = (a: ReviewCheckout, b: ReviewCheckout): boolean =>
  a.live === b.live &&
  a.differences.length === b.differences.length &&
  a.differences.every((d, i) => d === b.differences[i]);

/**
 * Keep `useLiveCheckout` derived for the active task until the returned stop
 * (the review checkout boot module). The head the right side was last live
 * at is kept per task, across task switches, so edits made there keep it
 * live; out of review mode it is forgotten (D124).
 */
export function installLiveCheckout(edits: UnsavedEdits): Teardown {
  /** Per task: the PR head its right side was last live at (`nextLiveAt`). */
  const liveHeads = new Map<string, string>();
  /** The checkout measure held (its key read, so fetched and refetched). */
  let held: { id: string; release: Unsubscribe } | null = null;
  /** The active task's last measure in, of whichever head (`measureFor`
   *  tells): it stands while HEAD moves, until the next is in. Another task's
   *  is no measure of this one's, nor its own from before it was left. */
  let lastFacts: { taskId: string; facts: CheckoutFacts | null } | null = null;

  const hold = (target: CheckoutTarget | null): void => {
    const id = target && prCheckouts.id(target);
    if ((held?.id ?? null) === id) return;
    held?.release();
    held = null;
    if (!target || !id) return;
    // Claimed before subscribing: the subscribe's own fetch may call back.
    const claim = { id, release: () => {} };
    held = claim;
    claim.release = prCheckouts.subscribe(target, update);
  };

  /** Any unsaved edit in a file the task holds (D100): a main-checkout
   *  task's edits leave out the worktrees under it. */
  const unsavedIn = (taskId: string): boolean => {
    const folders = activeTaskFolders(useProjects.getState().tasksByProject);
    return edits.any((uri) =>
      holdersOf(folders, (dir) => edits.pathIn(dir, uri)).some((h) => h.taskId === taskId),
    );
  };

  const derive = (): { taskId: string | null; checkout: ReviewCheckout } => {
    const projects = useProjects.getState();
    const task = selectActiveTask(projects) ?? null;
    if (!task) {
      hold(null);
      return { taskId: null, checkout: NOT_LIVE };
    }
    if (lastFacts?.taskId !== task.id) lastFacts = { taskId: task.id, facts: null };
    const mode = useReviewModes.getState().modes[task.id];
    const review = mode
      ? (prReviews.get({ projectId: task.projectId, cwd: task.path, number: mode.number }).data ??
        null)
      : null;
    // A status kept from before, being read again, is no word on the checkout now.
    const read = gitStatus.get(task.path);
    const status = read.stale ? null : (read.data ?? null);
    const head = review?.head ?? null;
    const target = head ? { cwd: task.path, head, headSha: status?.headSha ?? null } : null;
    hold(target);
    if (!review || !target) {
      // Out of review mode it is forgotten: entering again starts afresh.
      liveHeads.delete(task.id);
      return { taskId: task.id, checkout: NOT_LIVE };
    }
    lastFacts.facts = prCheckouts.get(target).data ?? lastFacts.facts;
    const hasGit = selectProjectHasGit(projects, task.projectId);
    const branch = status
      ? status.branch
      : hasGit
        ? (useGit.getState().branchByTask[task.id] ?? task.branch)
        : '';
    // Unknown (null) until the task's own status is in.
    const uncommitted = unsavedIn(task.id) || (status ? status.files.length > 0 : null);
    const liveAt = liveHeads.get(task.id) ?? null;
    const at = measureFor(lastFacts.facts, task.path, head);
    const checkout = reviewCheckout({
      facts: at,
      branch,
      headRef: review.headRef,
      uncommitted,
      wasLive: liveAt !== null && liveAt === head,
    });
    const next = nextLiveAt({ live: checkout.live, head, facts: at, liveAt });
    if (next === null) liveHeads.delete(task.id);
    else liveHeads.set(task.id, next);
    return { taskId: task.id, checkout };
  };

  // One derivation at a time: a change heard while deriving derives again after.
  let deriving = false;
  let again = false;
  function update(): void {
    if (deriving) {
      again = true;
      return;
    }
    deriving = true;
    try {
      do {
        again = false;
        const next = derive();
        const now = useLiveCheckout.getState();
        if (next.taskId !== now.taskId || !sameCheckout(next.checkout, now.checkout)) {
          useLiveCheckout.setState(next);
        }
      } while (again);
    } finally {
      deriving = false;
    }
  }

  const stops = [
    useProjects.subscribe(update),
    useReviewModes.subscribe(update),
    useGit.subscribe(update),
    gitStatus.watch(update),
    prReviews.watch(update),
    edits.subscribe(update),
  ];
  update();
  return () => {
    for (const stop of stops) stop();
    hold(null);
    useLiveCheckout.setState({ taskId: null, checkout: NOT_LIVE });
  };
}
