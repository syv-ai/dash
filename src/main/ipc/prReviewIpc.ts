import { handle } from './handle';
import { z } from 'zod';
import { IpcError } from './validate';
import { projectCheckoutShape } from '@shared/ipc/contracts';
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
import { PR_REACTIONS } from '@shared/prReactions';

const provider = z.enum(['github', 'ado']);
const reviewOf = { taskId: z.string(), provider, number: z.number() };
/** Text the person wrote: not blank, and posted as written (a leading indent is a code block). */
const nonBlankText = z.string().refine((s) => s.trim().length > 0, 'must not be blank');
const reaction = z.enum(PR_REACTIONS);
const verdict = z.enum([
  'comment',
  'approve',
  'request_changes',
  'approve_with_suggestions',
  'wait_for_author',
  'reject',
]);

/** PR review for the diff editor, on GitHub or Azure DevOps.
 *  Every forge call names the project and checkout; main picks the provider from the
 *  project's remote, so the renderer never does. */
export function registerPrReviewIpc(): void {
  /** The open PRs from and into the task's branch, and the PR it is in review
   *  mode for, ended when it no longer holds (see `settleReviewMode`). */
  handle('prReview:relevant', [z.looseObject({ taskId: z.string() })], async (_e, args) => {
    return { success: true, data: await appTaskPrs(args.taskId) };
  });

  handle(
    'prReview:load',
    [z.looseObject({ ...projectCheckoutShape, number: z.number() })],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return { success: true, data: await loadPrReview(adapter, ctx, args.number) };
    },
  );

  handle(
    'prReview:setResolved',
    [
      z.looseObject({
        ...projectCheckoutShape,
        number: z.number(),
        threadId: z.string(),
        resolved: z.boolean(),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      await adapter.setResolved(ctx, args.number, args.threadId, args.resolved);
      return { success: true };
    },
  );

  /** Give or take back the viewer's reaction on a comment, posted on the
   *  click like Resolve; the renderer undoes it if the forge refuses. */
  handle(
    'prReview:react',
    [
      z.looseObject({
        ...projectCheckoutShape,
        number: z.number(),
        commentId: z.string().min(1),
        content: reaction,
        on: z.boolean(),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      await adapter.react(ctx, args.number, args.commentId, args.content, args.on);
      return { success: true };
    },
  );

  /** Where the checkout at `cwd` stands against PR head `head`; null when
   *  `head` isn't in the checkout (see `checkoutVsHead`). */
  handle(
    'prReview:checkout',
    [z.looseObject({ cwd: z.string(), head: z.string() })],
    async (_e, args) => {
      return { success: true, data: await checkoutVsHead(args.cwd, args.head) };
    },
  );

  /** Enter review mode for a PR (null exits it). */
  handle(
    'prReview:setMode',
    [
      z.looseObject({
        taskId: z.string(),
        pr: z.object({ provider, number: z.number() }).nullable(),
      }),
    ],
    (_e, args) => {
      appSetReviewMode(args.taskId, args.pr);
      return { success: true };
    },
  );

  /** The PR's files the task marked viewed: path → the blob they were viewed at. */
  handle('prReview:viewed', [z.looseObject(reviewOf)], (_e, args) => {
    return { success: true, data: viewedFilesRepo().list(args.taskId, args) };
  });

  /** Mark a PR file viewed at its head blob; a null blob unmarks it. */
  handle(
    'prReview:setViewed',
    [z.looseObject({ ...reviewOf, path: z.string(), blob: z.string().nullable() })],
    (_e, args) => {
      viewedFilesRepo().set(args.taskId, args, args.path, args.blob);
      return { success: true };
    },
  );

  handle('prReview:getSummary', [z.looseObject(reviewOf)], (_e, args) => {
    return { success: true, data: taskReviews().getSummary(args.taskId, args) };
  });

  /** The person's edit of the draft summary; an empty one clears it. Given the
   *  version they started from, a summary the agent wrote since isn't overwritten. */
  handle(
    'prReview:setSummary',
    [z.looseObject({ ...reviewOf, body: z.string(), ifUnchangedSince: z.string().optional() })],
    (_e, args) => {
      try {
        const reviews = taskReviews();
        reviews.setSummary(
          args.taskId,
          args,
          { body: args.body, author: 'user' },
          args.ifUnchangedSince,
        );
        return { success: true, data: reviews.getSummary(args.taskId, args) };
      } catch (err) {
        if (err instanceof SummaryConflictError) {
          throw new IpcError(err.message, 'CONFLICT', { data: err.current });
        }
        throw err;
      }
    },
  );

  /** Submit the task's drafts for the PR with a verdict (see `TaskReviews.submit`). A
   *  write the provider refused still answers `success`, carrying the error, so
   *  the renderer can show its fix. */
  handle(
    'prReview:submit',
    [
      z.looseObject({
        ...projectCheckoutShape,
        taskId: z.string(),
        number: z.number(),
        verdict,
        body: z.string(),
      }),
    ],
    async (_e, args) => {
      const { provider, adapter, ctx } = prContextFor(args.projectId, args.cwd);
      const result = await taskReviews().submit(
        args.taskId,
        { provider, number: args.number },
        { adapter, ctx },
        args.verdict,
        args.body,
      );
      return { success: true, data: result };
    },
  );

  /** Post a reply to a thread at once (outside any review) and delete the draft
   *  it came from; answers the posted comment. */
  handle(
    'prReview:reply',
    [
      z.looseObject({
        ...projectCheckoutShape,
        taskId: z.string(),
        number: z.number(),
        threadId: z.string(),
        body: nonBlankText,
        draftId: z.string().optional(),
      }),
    ],
    async (_e, args) => {
      const { provider, adapter, ctx } = prContextFor(args.projectId, args.cwd);
      const posted = await taskReviews().reply(
        args.taskId,
        { provider, number: args.number },
        { adapter, ctx },
        { threadId: args.threadId, body: args.body, draftId: args.draftId },
      );
      return { success: true, data: posted };
    },
  );

  /** Reply to a general comment (the PR's conversation) at once, on the
   *  person's Post reply; no draft is kept. Answers the posted comment. */
  handle(
    'prReview:replyGeneral',
    [
      z.looseObject({
        ...projectCheckoutShape,
        number: z.number(),
        to: z.object({ id: z.string().min(1), author: z.string(), body: z.string() }),
        body: nonBlankText,
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return {
        success: true,
        data: await adapter.replyGeneral(ctx, args.number, args.to, args.body),
      };
    },
  );
}
