import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import {
  prContextFor,
  prContextForProject,
  UnsupportedForgeError,
  appPrContextDeps as appDeps,
  appSetReviewMode,
  appTaskPrs,
  loadPrDetails,
  loadPrReview,
  taskReviews,
  SummaryConflictError,
  prsForCheckout,
  writeCiReport,
  prViewedFilesRepo,
} from '@main/services/review';
import { checkoutVsHead, GitService } from '@main/services/git';
import { PR_REACTIONS } from '@shared/prReactions';

const where = { projectId: z.string(), cwd: z.string() };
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

/**
 * PR review for the diff editor, on GitHub or Azure DevOps. Every call names
 * the project and checkout; main picks the provider from the project's remote,
 * so the renderer never does.
 */
export function registerPrReviewIpc(): void {
  /** The open PRs from and into the task's branch, and the PR it is in review
   *  mode for, ended when it no longer holds (see `settleReviewMode`). */
  handle('prReview:relevant', [z.looseObject({ taskId: z.string() })], async (_e, args) => {
    return { success: true, data: await appTaskPrs(args.taskId) };
  });

  /** The PRs from the branch checked out at `cwd` (see `prsForCheckout`). */
  handle(
    'pr:forCheckout',
    [z.looseObject({ ...where, defaultBranch: z.string() })],
    async (_e, args) => {
      try {
        const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
        return { success: true, data: await prsForCheckout(adapter, ctx, args.defaultBranch) };
      } catch (err) {
        // A forge Dash has no provider for has no PRs to show, rather than a failed lookup.
        if (err instanceof UnsupportedForgeError) return { success: true, data: [] };
        return errorResponse(err);
      }
    },
  );

  /** The repo's open PRs, to start a task on. */
  handle('pr:listOpen', [z.looseObject(where)], async (_e, args) => {
    const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
    return { success: true, data: await adapter.listOpen(ctx) };
  });

  /** Fetch a PR's head into a local branch for a new task's worktree. */
  handle(
    'pr:prepareBranch',
    [z.looseObject({ ...where, number: z.number(), headRefName: z.string().min(1) })],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
      const branch = await adapter.prepareBranch(ctx, args);
      // The head may already be checked out (a prior task on this PR). The
      // modal blocks a worktree-existing checkout on it, same as any branch.
      const checkedOut = (await GitService.getCheckedOutBranches(args.cwd)).has(branch);
      return { success: true, data: { branch, checkedOut } };
    },
  );

  /** "Fix CI": write the PR's failed checks to a file in the checkout (see `writeCiReport`). */
  handle(
    'pr:writeCiReport',
    [
      z.looseObject({
        ...where,
        number: z.number(),
        url: z.string(),
        headSha: z.string().optional(),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
      const { number, url, headSha } = args;
      return { success: true, data: await writeCiReport(adapter, ctx, { number, url, headSha }) };
    },
  );

  /** All the project's open PRs, newest first, with where you stand on each
   *  (see `groupProjectPrs`); null on a forge Dash has no provider for. Not
   *  `pr:listOpen`, which lists less of each PR, for the new-task PR list. */
  handle('pr:listProject', [z.looseObject({ projectId: z.string() })], async (_e, args) => {
    try {
      const { adapter, ctx } = prContextForProject(args.projectId, appDeps);
      return { success: true, data: await adapter.list(ctx) };
    } catch (err) {
      if (err instanceof UnsupportedForgeError) return { success: true, data: null };
      return errorResponse(err);
    }
  });

  /** PR `number` of the project as its forge tells it, with no git call
   *  (see `PrDetails`): the project's PR list expands a row into it. */
  handle(
    'pr:details',
    [z.looseObject({ projectId: z.string(), number: z.number() })],
    async (_e, args) => {
      const { adapter, ctx } = prContextForProject(args.projectId, appDeps);
      return { success: true, data: await loadPrDetails(adapter, ctx, args.number) };
    },
  );

  handle('prReview:load', [z.looseObject({ ...where, number: z.number() })], async (_e, args) => {
    const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
    return { success: true, data: await loadPrReview(adapter, ctx, args.number) };
  });

  handle(
    'prReview:setResolved',
    [
      z.looseObject({
        ...where,
        number: z.number(),
        threadId: z.string(),
        resolved: z.boolean(),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
      await adapter.setResolved(ctx, args.number, args.threadId, args.resolved);
      return { success: true };
    },
  );

  /** Give or take back the viewer's reaction on a comment, at once (posts on
   *  the click, D194). */
  handle(
    'prReview:react',
    [
      z.looseObject({
        ...where,
        number: z.number(),
        commentId: z.string().min(1),
        content: reaction,
        on: z.boolean(),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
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
    return { success: true, data: prViewedFilesRepo().list(args.taskId, args) };
  });

  /** Mark a PR file viewed at its head blob; a null blob unmarks it. */
  handle(
    'prReview:setViewed',
    [z.looseObject({ ...reviewOf, path: z.string(), blob: z.string().nullable() })],
    (_e, args) => {
      prViewedFilesRepo().set(args.taskId, args, args.path, args.blob);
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
          return { success: false, error: err.message, code: 'CONFLICT', data: err.current };
        }
        return errorResponse(err);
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
        ...where,
        taskId: z.string(),
        number: z.number(),
        verdict,
        body: z.string(),
      }),
    ],
    async (_e, args) => {
      const { provider, adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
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
        ...where,
        taskId: z.string(),
        number: z.number(),
        threadId: z.string(),
        body: nonBlankText,
        draftId: z.string().optional(),
      }),
    ],
    async (_e, args) => {
      const { provider, adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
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
        ...where,
        number: z.number(),
        to: z.object({ id: z.string().min(1), author: z.string(), body: z.string() }),
        body: nonBlankText,
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd, appDeps);
      return {
        success: true,
        data: await adapter.replyGeneral(ctx, args.number, args.to, args.body),
      };
    },
  );
}
