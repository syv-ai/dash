import { MessageSquare } from 'lucide-react';
import type { PullRequestInfo } from '@shared/pr';
import {
  buildReviewPrompt,
  onBranchPrs,
  reloadPrReview,
  unresolvedThreads,
} from '@renderer/features/review';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { typeIntoTask } from '@renderer/features/conversation/browser';
import { clock, storage, toast, track, type Unsubscribe } from '@renderer/platform';
import { newReviewComments, type SeenReview } from './prReviewNotices';
import { seenKey } from './seenStore';
import { plural } from '@renderer/lib';

const SEEN = seenKey<Record<string, SeenReview>>('prReviewCommentsSeen');
/** At most one review lookup per task this often, however often its PRs are polled. */
const MIN_INTERVAL_MS = 60_000;

/**
 * When polling sees another person's new comments in an open PR's unresolved
 * review threads or its conversation, offer once to send them to the task as
 * a draft. One `seen` map
 * for the run, kept across restarts; one look per task at a time: a trigger
 * while a look is in flight is skipped (race #235).
 */
export function offerReviewComments(): Unsubscribe {
  const seen = storage.get(SEEN);
  const lastLook: Record<string, number> = {};
  const inFlight = new Set<string>();
  let stopped = false;

  const look = async (taskId: string, projectId: string, cwd: string, prNumber: number) => {
    const loaded = await reloadPrReview({ projectId, cwd, number: prNumber });
    if (stopped || !loaded.ok) return;
    const review = loaded.review;
    const { threads, comments, count, next } = newReviewComments(
      seen[taskId],
      review,
      unresolvedThreads(review),
    );
    seen[taskId] = next;
    storage.set(SEEN, seen);
    const task = selectTaskById(useProjects.getState(), taskId);
    if (count === 0 || !task || task.archivedAt) return;
    toast.offer(`${plural(count, 'new review comment')} on PR #${prNumber}`, {
      meta: task.name,
      icon: MessageSquare,
      key: `review-comments:${taskId}`,
      action: {
        label: 'Send to task',
        onClick: () => {
          track('review_comments_sent', { count });
          void typeIntoTask(taskId, buildReviewPrompt(review, { threads, comments }));
        },
      },
    });
    track('review_comments_offered', { count });
  };

  // Each task's newest current PR: a change in any task's PRs is the occasion
  // to look at every open one (at most once a minute each).
  const newest = new Map<string, PullRequestInfo | undefined>();
  const off = onBranchPrs((changed, found) => {
    newest.set(changed, found.current[0]);
    const projectsState = useProjects.getState();
    const now = clock.now();
    for (const [taskId, pr] of newest) {
      if (!pr || pr.state !== 'open' || inFlight.has(taskId)) continue;
      if (now - (lastLook[taskId] ?? 0) < MIN_INTERVAL_MS) continue;
      const task = selectTaskById(projectsState, taskId);
      const project = projectsState.projects.find((p) => p.id === task?.projectId);
      const cwd = task?.path || project?.path;
      if (!task || task.archivedAt || !cwd) continue;
      lastLook[taskId] = now;
      inFlight.add(taskId);
      void look(taskId, task.projectId, cwd, pr.number).finally(() => inFlight.delete(taskId));
    }
  });
  return () => {
    stopped = true;
    off();
  };
}
