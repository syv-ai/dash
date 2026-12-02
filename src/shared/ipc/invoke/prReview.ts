import type {
  CheckoutVsHead,
  IpcFailure,
  IpcResponse,
  PrDetails,
  PrProvider,
  PrReactionContent,
  PrRef,
  PrReview,
  PrReviewComment,
  PrReviewSummary,
  PrVerdict,
  PullRequest,
  PullRequestInfo,
  RelevantPr,
  SubmitResult,
  TaskPrs,
} from '../../types';
import type { GeneralReplyTarget } from '../../prGeneralReply';
import type { Direct } from '../contract';

/** A task's PRs and their review in the diff editor, on the project's provider (GitHub or Azure DevOps). */
export interface PrReviewInvoke {
  /** The PRs from the branch checked out at `cwd`, newest first, current ones flagged. */
  'pr:forCheckout': Direct<
    'prForCheckout',
    [args: { projectId: string; cwd: string; defaultBranch: string }],
    IpcResponse<PullRequestInfo[]>
  >;
  /** The repo's open PRs, newest first, to start a task on. */
  'pr:listOpen': Direct<
    'prListOpen',
    [args: { projectId: string; cwd: string }],
    IpcResponse<PullRequest[]>
  >;
  /** Fetch PR `number`'s head into a local branch for a worktree. */
  'pr:prepareBranch': Direct<
    'prPrepareBranch',
    [args: { projectId: string; cwd: string; number: number; headRefName: string }],
    IpcResponse<{ branch: string; checkedOut: boolean }>
  >;
  /**
   * "Fix CI": write PR `number`'s failed checks to a Markdown file in the
   * checkout at `cwd`; the prompt pointing at it, or null when none failed.
   */
  'pr:writeCiReport': Direct<
    'prWriteCiReport',
    [args: { projectId: string; cwd: string; number: number; url: string; headSha?: string }],
    IpcResponse<{ prompt: string; file: string } | null>
  >;
  /** The open PRs from and into the task's branch (null when the forge
   *  couldn't be asked), and the PR it is in review mode for. */
  'prReview:relevant': Direct<'prReviewRelevant', [args: { taskId: string }], IpcResponse<TaskPrs>>;
  /** PR `number`'s threads and general comments, with its base and head fetched into `cwd`. */
  'prReview:load': Direct<
    'prReviewLoad',
    [args: { projectId: string; cwd: string; number: number }],
    IpcResponse<PrReview>
  >;
  /** All the project's open PRs, newest first, with where you stand on each
   *  and the issues each closes; null on a forge Dash has no provider for. */
  'pr:listProject': Direct<
    'prListProject',
    [args: { projectId: string }],
    IpcResponse<RelevantPr[] | null>
  >;
  /** PR `number` of the project as its forge tells it, with no git call:
   *  its review without the git-derived fields (see `PrDetails`). */
  'pr:details': Direct<
    'prDetails',
    [args: { projectId: string; number: number }],
    IpcResponse<PrDetails>
  >;
  /** Resolve or reactivate a thread on the PR, at once. */
  'prReview:setResolved': Direct<
    'prReviewSetResolved',
    [args: { projectId: string; cwd: string; number: number; threadId: string; resolved: boolean }],
    IpcResponse<void>
  >;
  /** Give (`on`) or take back the viewer's reaction on a comment of PR `number`, at once. */
  'prReview:react': Direct<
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
  'prReview:submit': Direct<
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
  'prReview:reply': Direct<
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
  'prReview:replyGeneral': Direct<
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
  'prReview:checkout': Direct<
    'prReviewCheckout',
    [args: { cwd: string; head: string }],
    IpcResponse<CheckoutVsHead | null>
  >;
  /** Enter review mode for a PR (null exits it). */
  'prReview:setMode': Direct<
    'prReviewSetMode',
    [args: { taskId: string; pr: PrRef | null }],
    IpcResponse<void>
  >;
  /** The PR's files the task marked viewed: path → the head blob they were viewed at. */
  'prReview:viewed': Direct<
    'prReviewViewed',
    [args: { taskId: string; provider: PrProvider; number: number }],
    IpcResponse<Record<string, string>>
  >;
  /** Mark a PR file viewed at `blob`; null unmarks it. */
  'prReview:setViewed': Direct<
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
  'prReview:getSummary': Direct<
    'prReviewGetSummary',
    [args: { taskId: string; provider: PrProvider; number: number }],
    IpcResponse<PrReviewSummary | null>
  >;
  /** Save the person's draft summary; an empty one clears it. Given
   *  `ifUnchangedSince`, a CONFLICT (with the current summary) if it changed. */
  'prReview:setSummary': Direct<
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
