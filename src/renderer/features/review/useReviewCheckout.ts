import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Task } from '@shared/types';
import { useResource } from '@renderer/platform';
import { useGit, useTaskBranch } from '@renderer/features/git';
import { useModeReview } from './prHooks';
import { prCheckouts } from './prStore';
import { useReviewSession } from './reviewSession';
import {
  checkoutNotice,
  measureFor,
  nextLiveAt,
  reviewCheckout,
  type ReviewCheckout,
} from './checkout';
import { anyDirtyUnder, dirtyVersion, subscribeDirty } from '@renderer/features/editor/browser';

/**
 * What the diff's right side is in the task's review mode (see
 * `reviewCheckout`), and the notice saying how the checkout differs from the
 * PR. The checkout is measured against the PR head in main, again each time
 * HEAD moves; unsaved edits in the editor count as uncommitted
 * changes. Out of review mode, or until its PR has loaded: not live, no
 * notice. Its own hook, not `useReviewMode`'s: the editor's workspace takes
 * `live`, and `useReviewMode` takes the workspace.
 */
export function useReviewCheckout(
  task: Pick<Task, 'id' | 'branch' | 'path' | 'projectId'>,
): ReviewCheckout & { notice: string | null } {
  const review = useModeReview(task);
  const status = useGit((s) => (s.gitStatusCwd === task.path ? s.gitStatus : null));
  const taskBranch = useTaskBranch(task);
  const branch = status ? status.branch : taskBranch;
  const head = review?.head ?? null;
  const headSha = status?.headSha ?? null;
  // Measured again as HEAD moves; this checkout's last measure stays until
  // the next is in.
  const target = useMemo(
    () => (head ? { cwd: task.path, head, headSha } : null),
    [task.path, head, headSha],
  );
  const facts = useResource(prCheckouts, target, { keepPrevious: true }).data ?? null;

  useSyncExternalStore(subscribeDirty, dirtyVersion);
  // Unknown (null) until the task's own status is in: a task switched to
  // still shows the last one's.
  const uncommitted = anyDirtyUnder(task.path) || (status ? status.files.length > 0 : null);
  // The head the right side was last live at: edits made there keep it live,
  // across a task switch too (the store's, not this mount's).
  const liveAt = useReviewSession((s) => s.liveHeads[task.id] ?? null);
  const at = measureFor(facts, task.path, head);
  const result = review
    ? reviewCheckout({
        facts: at,
        branch,
        headRef: review.headRef,
        uncommitted,
        wasLive: liveAt !== null && liveAt === head,
      })
    : { live: false, differences: [] };
  // Out of review mode it is forgotten: entering again starts afresh (D124).
  const next = review ? nextLiveAt({ live: result.live, head, facts: at, liveAt }) : null;
  useEffect(() => {
    useReviewSession.getState().setLiveHead(task.id, next);
  }, [task.id, next]);
  return { ...result, notice: checkoutNotice(result.differences) };
}
