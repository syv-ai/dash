import { useMemo } from 'react';
import type { DiffComment } from '@shared/diffComments';
import type { PrReactionContent } from '@shared/prReactions';
import type { PrReview, PrReviewComment, PrReviewThread } from '@shared/pr';
import { useReviewSession } from '../reviewSession';
import { buildReviewPrompt } from '../reviewPrompt';
import { writeErrorText } from '../labels';
import { mentionCandidates } from '@renderer/features/comments';
import { toast } from '@renderer/platform';
import { typeIntoTask } from '@renderer/features/conversation/browser';

/** What a thread card works with, wherever it is drawn (under its line in
 *  the editor, or in the Threads tab): the PR, who owns drafts, and the
 *  writes a card can make. */
export interface PrThreadContext {
  review: PrReview;
  /** The PR's draft scope; null without a task to own drafts. */
  draftScope: string | null;
  /** Why a thread can't take a draft reply now (no draft scope); null when it can. */
  replyBlocked: string | null;
  /** On the own PR: post a draft reply at once, and resolve its thread too
   *  with `resolve` (Post reply / Post & resolve); null elsewhere. A refusal
   *  toasts and keeps the draft. */
  postReply: ((draft: DiffComment, resolve: boolean) => void) | null;
  /** Who `@` completes from in a reply. */
  mentions: string[];
  setResolved: (thread: PrReviewThread, resolved: boolean) => void;
  /** Type the thread into the task's prompt ("Ask agent"). */
  ask: (thread: PrReviewThread) => void;
  /** Reply to a general comment (the PR's conversation): posts at once, on
   *  the person's Post reply: no draft, since nothing else would send it. Answers
   *  whether it posted; a refusal toasts. */
  replyGeneral: (comment: PrReviewComment, text: string) => Promise<boolean>;
  /** Give or take back the viewer's reaction: posts at once, like a resolve. */
  react: (comment: PrReviewComment, content: PrReactionContent, on: boolean) => void;
}

/**
 * The thread cards' context for a PR: null until its review has loaded or
 * without a project. A failed write is undone in the store and toasts here,
 * once for both places a card is drawn.
 */
export function usePrThreadContext({
  review,
  projectId,
  cwd,
  taskId,
  draftScope,
}: {
  review: PrReview | null;
  projectId: string | null;
  cwd: string;
  taskId: string | null;
  draftScope: string | null;
}): PrThreadContext | null {
  return useMemo(() => {
    if (!review || !projectId) return null;
    const store = useReviewSession.getState;
    return {
      review,
      draftScope,
      replyBlocked: draftScope
        ? null
        : taskId
          ? "The task's drafts are still loading"
          : 'Replies are drafted in a task; open this PR from one',
      postReply:
        review.viewerIsAuthor && draftScope && taskId
          ? (draft, resolve) =>
              void store()
                .postReply({ projectId, cwd, taskId, review }, draft, resolve)
                .then((r) => {
                  if (r.ok)
                    toast.success(resolve ? 'Reply posted; thread resolved' : 'Reply posted');
                  else if (r.posted)
                    toast.error(
                      `Reply posted, but the thread wasn't resolved: ${writeErrorText(r.error)}`,
                    );
                  else toast.error(`Could not post the reply: ${writeErrorText(r.error)}`);
                })
          : null,
      mentions: mentionCandidates(review),
      setResolved: (thread, resolved) =>
        void store()
          .setResolved(projectId, cwd, review, thread.id, resolved)
          .then((r) => {
            if (!r.ok)
              toast.error(
                `Could not ${resolved ? 'resolve' : 'reactivate'} the thread: ${writeErrorText(r.error)}`,
              );
          }),
      ask: (thread) => {
        if (taskId) void typeIntoTask(taskId, buildReviewPrompt(review, { threads: [thread] }));
      },
      replyGeneral: async (comment, text) => {
        const r = await store().replyGeneral(projectId, cwd, review, comment, text);
        if (r.ok) toast.success('Reply posted');
        else toast.error(`Could not post the reply: ${writeErrorText(r.error)}`);
        return r.ok;
      },
      react: (comment, content, on) =>
        void store()
          .react(projectId, cwd, review, comment.id, content, on)
          .then((r) => {
            if (!r.ok)
              toast.error(
                `Could not ${on ? 'add' : 'remove'} the reaction: ${writeErrorText(r.error)}`,
              );
          }),
    };
  }, [review, projectId, cwd, taskId, draftScope]);
}
