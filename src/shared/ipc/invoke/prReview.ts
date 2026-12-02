import type {
  CheckoutVsHead,
  PrProvider,
  PrRef,
  PrReview,
  PrReviewComment,
  PrReviewSummary,
  PrVerdict,
  SubmitResult,
  TaskPrs,
} from '../../pr';
import type { IpcFailure, IpcResponse } from '../../ipcResponse';
import type { PrReactionContent } from '../../prReactions';
import type { GeneralReplyTarget } from '../../prGeneralReply';
import type { Invoke } from '../contract';

/** A task's PRs and their review in the diff editor, on the project's provider (GitHub or Azure DevOps). */
export interface PrReviewInvoke {
  /** The open PRs from and into the task's branch (null when the forge
   *  couldn't be asked), and the PR it is in review mode for. */
  'prReview:relevant': Invoke<'prReviewRelevant', [args: { taskId: string }], IpcResponse<TaskPrs>>;
  /** PR `number`'s threads and general comments, with its base and head fetched into `cwd`. */
  'prReview:load': Invoke<
    'prReviewLoad',
    [args: { projectId: string; cwd: string; number: number }],
    IpcResponse<PrReview>
  >;
  /** Resolve or reactivate a thread on the PR, at once. */
  'prReview:setResolved': Invoke<
    'prReviewSetResolved',
    [args: { projectId: string; cwd: string; number: number; threadId: string; resolved: boolean }],
    IpcResponse<void>
  >;
  /** Give (`on`) or take back the viewer's reaction on a comment of PR `number`, at once. */
  'prReview:react': Invoke<
    'prReviewReact',
    [
      args: {
        projectId: string;
        cwd: string;
        number: number;
        commentId: string;
        content: PrReactionContent;
        on: boolean;
      },
    ],
    IpcResponse<void>
  >;
  /** Submit the task's drafts for PR `number` with a verdict and summary. */
  'prReview:submit': Invoke<
    'prReviewSubmit',
    [
      args: {
        projectId: string;
        cwd: string;
        taskId: string;
        number: number;
        verdict: PrVerdict;
        body: string;
      },
    ],
    IpcResponse<SubmitResult>
  >;
  /** Post a reply to a thread of PR `number` at once, outside any review, and
   *  delete draft `draftId` if given. Answers the posted comment. */
  'prReview:reply': Invoke<
    'prReviewReply',
    [
      args: {
        projectId: string;
        cwd: string;
        taskId: string;
        number: number;
        threadId: string;
        body: string;
        draftId?: string;
      },
    ],
    IpcResponse<PrReviewComment>
  >;
  /** Reply to general comment `to` of PR `number` at once (a quoting PR
   *  comment on GitHub, a reply in its thread on ADO). Answers the posted comment. */
  'prReview:replyGeneral': Invoke<
    'prReviewReplyGeneral',
    [
      args: {
        projectId: string;
        cwd: string;
        number: number;
        to: GeneralReplyTarget;
        body: string;
      },
    ],
    IpcResponse<PrReviewComment>
  >;
  /** Where the checkout at `cwd` stands against PR head `head`; null when
   *  `head` isn't in the checkout. */
  'prReview:checkout': Invoke<
    'prReviewCheckout',
    [args: { cwd: string; head: string }],
    IpcResponse<CheckoutVsHead | null>
  >;
  /** Enter review mode for a PR (null exits it). */
  'prReview:setMode': Invoke<
    'prReviewSetMode',
    [args: { taskId: string; pr: PrRef | null }],
    IpcResponse<void>
  >;
  /** The PR's files the task marked viewed: path → the head blob they were viewed at. */
  'prReview:viewed': Invoke<
    'prReviewViewed',
    [args: { taskId: string; provider: PrProvider; number: number }],
    IpcResponse<Record<string, string>>
  >;
  /** Mark a PR file viewed at `blob`; null unmarks it. */
  'prReview:setViewed': Invoke<
    'prReviewSetViewed',
    [
      args: {
        taskId: string;
        provider: PrProvider;
        number: number;
        path: string;
        blob: string | null;
      },
    ],
    IpcResponse<void>
  >;
  /** The task's draft summary for PR `number` (its PR-level comment), or null. */
  'prReview:getSummary': Invoke<
    'prReviewGetSummary',
    [args: { taskId: string; provider: PrProvider; number: number }],
    IpcResponse<PrReviewSummary | null>
  >;
  /** Save the person's draft summary; an empty one clears it. Given
   *  `ifUnchangedSince`, a CONFLICT (with the current summary) if it changed. */
  'prReview:setSummary': Invoke<
    'prReviewSetSummary',
    [
      args: {
        taskId: string;
        provider: PrProvider;
        number: number;
        body: string;
        ifUnchangedSince?: string;
      },
    ],
    IpcResponse<PrReviewSummary | null, IpcFailure<'CONFLICT', PrReviewSummary | null>>
  >;
}
