import { prReviewContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { IpcError } from './validate';
import {
  prContextFor,
  appSetReviewMode,
  appTaskPrs,
  loadPrReview,
  taskReviews,
  SummaryConflictError,
  viewedFilesRepo,
} from '@main/services/review';
import { checkoutVsHead } from '@main/services/git';

/** PR review for the diff editor, on GitHub or Azure DevOps. */
export function registerPrReviewIpc(): void {
  implement(prReviewContract, {
    /** Ends the review mode when it no longer holds (see `settleReviewMode`). */
    'prReview:relevant': (_e, args) => appTaskPrs(args.taskId),

    'prReview:load': (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return loadPrReview(adapter, ctx, args.number);
    },

    'prReview:setResolved': async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      await adapter.setResolved(ctx, args.number, args.threadId, args.resolved);
    },

    /** Posted on the click like Resolve; the renderer undoes it if the forge refuses. */
    'prReview:react': async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      await adapter.react(ctx, args.number, args.commentId, args.content, args.on);
    },

    /** See `checkoutVsHead`. */
    'prReview:checkout': (_e, args) => checkoutVsHead(args.cwd, args.head),

    'prReview:setMode': (_e, args) => appSetReviewMode(args.taskId, args.pr),

    'prReview:viewed': (_e, args) => viewedFilesRepo().list(args.taskId, args),

    'prReview:setViewed': (_e, args) =>
      viewedFilesRepo().set(args.taskId, args, args.path, args.blob),

    'prReview:getSummary': (_e, args) => taskReviews().getSummary(args.taskId, args),

    /** Given the version the person started from, a summary the agent wrote since isn't overwritten. */
    'prReview:setSummary': (_e, args) => {
      try {
        const reviews = taskReviews();
        reviews.setSummary(
          args.taskId,
          args,
          { body: args.body, author: 'user' },
          args.ifUnchangedSince,
        );
        return reviews.getSummary(args.taskId, args);
      } catch (err) {
        if (err instanceof SummaryConflictError) {
          throw new IpcError(err.message, 'CONFLICT', { data: err.current });
        }
        throw err;
      }
    },

    /** See `TaskReviews.submit`. A write the provider refused still answers
     *  `success`, carrying the error, so the renderer can show its fix. */
    'prReview:submit': (_e, args) => {
      const { provider, adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return taskReviews().submit(
        args.taskId,
        { provider, number: args.number },
        {
          adapter,
          ctx,
          prFiles: async () =>
            (await loadPrReview(adapter, ctx, args.number)).files.map((f) => f.path),
        },
        args.verdict,
        args.body,
      );
    },

    /** Deletes the draft the reply came from. */
    'prReview:reply': (_e, args) => {
      const { provider, adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return taskReviews().reply(
        args.taskId,
        { provider, number: args.number },
        { adapter, ctx },
        { threadId: args.threadId, body: args.body, draftId: args.draftId },
      );
    },

    /** On the person's Post reply; no draft is kept. */
    'prReview:replyGeneral': (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return adapter.replyGeneral(ctx, args.number, args.to, args.body);
    },
  });
}
