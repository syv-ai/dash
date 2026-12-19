import { z } from 'zod';
import type {
  CheckoutVsHead,
  PrReview,
  PrReviewComment,
  PrReviewSummary,
  SubmitResult,
  TaskPrs,
} from '../../pr';
import type { IpcFailure } from '../../ipcResponse';
import { PR_REACTIONS } from '../../prReactions';
import { invoke, returns, type DomainContract } from './define';
import { projectCheckoutShape } from './schemas';

const provider = z.enum(['github', 'ado']);
/** A task's review of one PR: the key its drafts, summary and viewed files are kept under. */
const reviewOf = { taskId: z.string(), provider, number: z.number() };
const prOf = { ...projectCheckoutShape, number: z.number() };
/** Text the person wrote: not blank, and posted as written (a leading indent is a code block). */
const nonBlankText = z.string().refine((s) => s.trim().length > 0, 'must not be blank');
const verdict = z.enum([
  'comment',
  'approve',
  'request_changes',
  'approve_with_suggestions',
  'wait_for_author',
  'reject',
]);

/** A task's PRs and their review in the diff editor, on the project's provider
 *  (GitHub or Azure DevOps). Every forge call names the project and checkout;
 *  main picks the provider from the project's remote, so the renderer never does. */
export const prReviewContract = {
  /** The open PRs from and into the task's branch (null when the forge
   *  couldn't be asked), and the PR it is in review mode for. */
  'prReview:relevant': invoke([z.object({ taskId: z.string() })], returns<TaskPrs>()),
  /** PR `number`'s threads and general comments, with its base and head fetched into `cwd`. */
  'prReview:load': invoke([z.object(prOf)], returns<PrReview>()),
  /** Resolve or reactivate a thread on the PR, at once. */
  'prReview:setResolved': invoke([
    z.object({ ...prOf, threadId: z.string(), resolved: z.boolean() }),
  ]),
  /** Give (`on`) or take back the viewer's reaction on a comment of PR `number`, at once. */
  'prReview:react': invoke([
    z.object({
      ...prOf,
      commentId: z.string().min(1),
      content: z.enum(PR_REACTIONS),
      on: z.boolean(),
    }),
  ]),
  /** Submit the task's drafts for PR `number` with a verdict and summary. */
  'prReview:submit': invoke(
    [z.object({ ...prOf, taskId: z.string(), verdict, body: z.string() })],
    returns<SubmitResult>(),
  ),
  /** Post a reply to a thread of PR `number` at once, outside any review, and
   *  delete draft `draftId` if given. Answers the posted comment. */
  'prReview:reply': invoke(
    [
      z.object({
        ...prOf,
        taskId: z.string(),
        threadId: z.string(),
        body: nonBlankText,
        draftId: z.string().optional(),
      }),
    ],
    returns<PrReviewComment>(),
  ),
  /** Reply to general comment `to` of PR `number` at once (a quoting PR
   *  comment on GitHub, a reply in its thread on ADO). Answers the posted comment. */
  'prReview:replyGeneral': invoke(
    [
      z.object({
        ...prOf,
        to: z.object({ id: z.string().min(1), author: z.string(), body: z.string() }),
        body: nonBlankText,
      }),
    ],
    returns<PrReviewComment>(),
  ),
  /** Where the checkout at `cwd` stands against PR head `head`; null when
   *  `head` isn't in the checkout. */
  'prReview:checkout': invoke(
    [z.object({ cwd: z.string(), head: z.string() })],
    returns<CheckoutVsHead | null>(),
  ),
  /** Enter review mode for a PR (null exits it). */
  'prReview:setMode': invoke([
    z.object({ taskId: z.string(), pr: z.object({ provider, number: z.number() }).nullable() }),
  ]),
  /** The PR's files the task marked viewed: path → the head blob they were viewed at. */
  'prReview:viewed': invoke([z.object(reviewOf)], returns<Record<string, string>>()),
  /** Mark a PR file viewed at `blob`; null unmarks it. */
  'prReview:setViewed': invoke([
    z.object({ ...reviewOf, path: z.string(), blob: z.string().nullable() }),
  ]),
  /** The task's draft summary for PR `number` (its PR-level comment), or null. */
  'prReview:getSummary': invoke([z.object(reviewOf)], returns<PrReviewSummary | null>()),
  /** Save the person's draft summary; an empty one clears it. Given
   *  `ifUnchangedSince`, a CONFLICT (with the current summary) if it changed. */
  'prReview:setSummary': invoke(
    [z.object({ ...reviewOf, body: z.string(), ifUnchangedSince: z.string().optional() })],
    returns<PrReviewSummary | null, IpcFailure<'CONFLICT', PrReviewSummary | null>>(),
  ),
} satisfies DomainContract<'prReview'>;
