import type { PrReview, PrReviewComment, PrReviewThread } from '@shared/pr';

/** Per task, the PR last looked at and the ids of its review comments seen so far. */
export interface SeenReview {
  pr: number;
  /** Comments in its unresolved threads. */
  ids: string[];
  /** Its conversation's comments and review summaries; absent while the
   *  conversation hasn't been looked at, so its first look only records too. */
  conversation?: string[];
}

/** What a look found new: the threads with new comments, the new
 *  conversation comments, and how many comments in all. */
export interface NewReviewComments {
  threads: PrReviewThread[];
  comments: PrReviewComment[];
  count: number;
  next: SeenReview;
}

/** A thread comment worth announcing: not the person's own (an agent's
 *  replies posted as them among them); an app's line comment is review. */
const announcedInThread = (c: PrReviewComment) => !c.byViewer;
/** A conversation comment worth announcing: not the person's own, nor an
 *  app's, which there are CI and deploy reports. */
const announcedInConversation = (c: PrReviewComment) => !c.byViewer && !c.byBot;

/**
 * Of `open`'s unresolved threads and the review's conversation, what has
 * announced comments (see above) not in `seen`, and what to remember next. The
 * first look at a PR only records, so an old PR doesn't announce its
 * history; ids are only added, so a reopened thread stays quiet.
 */
export function newReviewComments(
  seen: SeenReview | undefined,
  review: PrReview,
  open: readonly PrReviewThread[],
): NewReviewComments {
  const ids = open.flatMap((t) => t.comments.map((c) => c.id));
  const said = review.conversation.map((c) => c.id);
  if (!seen || seen.pr !== review.number) {
    return {
      threads: [],
      comments: [],
      count: 0,
      next: { pr: review.number, ids, conversation: said },
    };
  }
  const known = new Set(seen.ids);
  const isNew = (c: PrReviewComment) => announcedInThread(c) && !known.has(c.id);
  const threads = open.filter((t) => t.comments.some(isNew));
  const saidBefore = seen.conversation && new Set(seen.conversation);
  const comments = saidBefore
    ? review.conversation.filter((c) => announcedInConversation(c) && !saidBefore.has(c.id))
    : [];
  const count = open.flatMap((t) => t.comments).filter(isNew).length + comments.length;
  return {
    threads,
    comments,
    count,
    next: {
      pr: review.number,
      ids: [...new Set([...seen.ids, ...ids])],
      conversation: [...new Set([...(seen.conversation ?? []), ...said])],
    },
  };
}
