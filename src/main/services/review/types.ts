import type {
  ForgeCapabilities,
  PrDetails,
  PrGitField,
  PrReview,
  PullRequest,
  PullRequestInfo,
  PrReviewComment,
  PrVerdict,
  RelevantPr,
  SubmitResult,
} from '@shared/pr';
import type { DiffCommentAnchor } from '@shared/diffComments';
import type { PrReactionContent } from '@shared/prReactions';
import type { GeneralReplyTarget } from '@shared/prGeneralReply';
import type { AdoAccess, FailedCheck, PrListFilter } from '@main/services/forge';

/** What a submit sends: the verdict, its summary, and the task's drafts for the PR. */
export interface PrSubmission {
  verdict: PrVerdict;
  body: string;
  /** New threads, on lines of the PR's (RIGHT) side or on a file as a whole. */
  comments: ({ draftId: string; path: string; body: string } & DiffCommentAnchor)[];
  replies: { draftId: string; threadId: string; body: string }[];
}

/** Where a PR call runs: the checkout, its project, and (ADO) the credentials. */
export interface PrContext {
  cwd: string;
  projectId: string;
  remote: string | null;
  ado?: AdoAccess & { repository: string };
}

/** The part of a PrReview local git provides the same way on every forge
 *  (see `loadPrReview`); the merge-base is the provider's to find. */
export type LocalPrFields = Exclude<PrGitField, 'base'>;

/** What a provider knows of a PR's review: everything but the local-git part
 *  and its forge's capabilities, which `loadPrReview` adds. */
export type ForgeReview = Omit<PrReview, LocalPrFields | 'capabilities'>;

/** What a provider tells of a PR without git: its details but for its
 *  forge's capabilities, which `loadPrDetails` adds. */
export type ForgeDetails = Omit<PrDetails, 'capabilities'>;

/** A provider's load: its review and the base branch's tip now (null when the
 *  forge doesn't say), for local git's behind count. */
export type ForgeLoad = ForgeReview & { baseTip: string | null };

/** One forge's PR operations, behind the shared model: everything Dash asks
 *  of a forge goes through here, so no caller names the forge. */
export interface ForgeProvider {
  /** What it offers beyond the shared model; stamped on each review it loads. */
  capabilities: ForgeCapabilities;
  /** Every PR from `branch`, in any state, with CI on the open ones (see
   *  `prsForCheckout`, which reads the branch and flags the current ones). */
  prsFrom(ctx: PrContext, branch: string): Promise<PullRequestInfo[]>;
  /** The repo's open PRs, newest first, to start a task on (the new-task PR list). */
  listOpen(ctx: PrContext): Promise<PullRequest[]>;
  /** Fetch PR `pr`'s head into a local branch for a worktree; answers the branch's name. */
  prepareBranch(ctx: PrContext, pr: Pick<PullRequest, 'number' | 'headRefName'>): Promise<string>;
  /** The PR's failed checks, each with what the forge tells of it (steps,
   *  annotations, the log up to the failure); a detail it can't read becomes a notice.
   *  `incomplete`: some of the PR's checks couldn't be read, so one may be missing. */
  failedChecks(
    ctx: PrContext,
    number: number,
  ): Promise<{ checks: FailedCheck[]; incomplete: boolean }>;
  /** The forge profile of commit `sha`'s author in the checkout at `cwd`, as
   *  the forge matched it; null where it matches none (or can't). */
  commitAuthorUrl(cwd: string, sha: string): Promise<string | null>;
  /** Open PRs, newest first; only those from or into a branch with `filter`.
   *  With `filter.numbers`, those PRs instead, in any state, in one read;
   *  a number the forge doesn't know is left out. */
  list(ctx: PrContext, filter?: PrListFilter): Promise<RelevantPr[]>;
  /** The PR's review as the forge tells it, with no git call (see `PrDetails`). */
  details(ctx: PrContext, number: number): Promise<ForgeDetails>;
  /** The PR's details and what git adds to them, with its base, head and
   *  base tip present in the checkout. */
  load(ctx: PrContext, number: number): Promise<ForgeLoad>;
  setResolved(ctx: PrContext, number: number, threadId: string, resolved: boolean): Promise<void>;
  /** The PR's head commit now: the version of its files a line draft is written on. */
  head(ctx: PrContext, number: number): Promise<string>;
  /** The id of the PR's thread that `ref` names (the thread's own id, or on GitHub
   *  one of its comments' node or REST ids), as a reply is posted to; null if none. */
  replyThread(ctx: PrContext, number: number, ref: string): Promise<string | null>;
  submit(ctx: PrContext, number: number, submission: PrSubmission): Promise<SubmitResult>;
  /** Post a reply to a thread at once, outside any review. */
  reply(ctx: PrContext, number: number, threadId: string, body: string): Promise<PrReviewComment>;
  /** Post a reply to general comment `to` (the PR's conversation) at once:
   *  a quoting PR comment on GitHub, a reply in its thread on ADO. */
  replyGeneral(
    ctx: PrContext,
    number: number,
    to: GeneralReplyTarget,
    body: string,
  ): Promise<PrReviewComment>;
  /** Give (`on`) or take back the viewer's reaction on comment `commentId`, at once. */
  react(
    ctx: PrContext,
    number: number,
    commentId: string,
    content: PrReactionContent,
    on: boolean,
  ): Promise<void>;
}
