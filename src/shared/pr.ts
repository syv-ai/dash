import type { PrReviewer, ReviewVerdict } from './prVerdict';
import type { PrReaction, PrReactionContent } from './prReactions';

export type PullRequestState = 'open' | 'merged' | 'closed';

/** A PR's checks, read, as one state: any failure fails it, then any still running. */
export type ChecksRollup = 'passing' | 'failing' | 'pending';

/** A PR's checks as a listing has them: read (`ChecksRollup`), or `unknown` when
 *  they couldn't be read, which says nothing of whether they pass. */
export type CiState = ChecksRollup | 'unknown';

/** Where a PR lives. */
export type PrProvider = 'github' | 'ado';

/** Which PR: its provider and number. */
export interface PrRef {
  provider: PrProvider;
  number: number;
}

/** Whether `a` and `b` name the same PR. */
export const samePr = (a: PrRef, b: PrRef): boolean =>
  a.provider === b.provider && a.number === b.number;

/** A review's outcome. GitHub offers comment / approve / request_changes; ADO's
 *  vote adds approve_with_suggestions / wait_for_author / reject. */
export type PrVerdict =
  | 'comment'
  | 'approve'
  | 'request_changes'
  | 'approve_with_suggestions'
  | 'wait_for_author'
  | 'reject';

/** One comment in a PR review thread, or a general PR comment. */
export interface PrReviewComment {
  id: string;
  author: string;
  /** The author's page on the forge; null where it has none (ADO). */
  authorUrl: string | null;
  body: string;
  createdAt: string;
  url: string;
  /** Reactions someone gave (count > 0), in the forge's order. */
  reactions: PrReaction[];
  /** The person wrote it (or an agent of theirs, posting as them). */
  byViewer: boolean;
  /** An app or service account wrote it, not a person. */
  byBot: boolean;
}

/** A review thread on a PR, anchored to a file and line. */
export interface PrReviewThread {
  id: string;
  path: string;
  /** Last line of the commented range (in the PR head's file for RIGHT, the base's
   *  for LEFT); null once outdated, or for a comment on the whole file. */
  line: number | null;
  /** First line of a multi-line comment, else null. */
  startLine: number | null;
  /** RIGHT: the PR's version of the file; LEFT: the base's (a removed line). */
  side: 'LEFT' | 'RIGHT';
  /** The lines it was left on have changed since. */
  isOutdated: boolean;
  resolved: boolean;
  comments: PrReviewComment[];
}

/** Where a PR stands on its forge. */
export type PrState = 'open' | 'draft' | 'merged' | 'closed';

/** The person's own latest review of a PR (GitHub's review, ADO's vote). */
export interface PrViewerReview {
  /** What it said: on GitHub an approval or change request outlasts a
   *  later plain comment, as on the forge. */
  state: Exclude<PrReviewer['state'], 'pending'>;
  /** When, ISO 8601; '' when the forge doesn't say. */
  at: string;
  /** Commits have landed on the PR since. */
  stale: boolean;
}

/** One CI check on a PR's head. */
export interface PrCheck {
  name: string;
  state: 'passing' | 'failing' | 'pending' | 'skipped';
  url: string | null;
}

/** Checks as one state: any failure fails it, then any still running, else they
 *  pass (skipped ones too); null without checks. */
export function ciOf(checks: readonly Pick<PrCheck, 'state'>[]): ChecksRollup | null {
  if (checks.length === 0) return null;
  if (checks.some((c) => c.state === 'failing')) return 'failing';
  return checks.some((c) => c.state === 'pending') ? 'pending' : 'passing';
}

/** Checks as one state where a part of them may not have been read (`incomplete`):
 *  a failure or a run still going that was read stands, as either already says
 *  "not green"; else `unknown`, never passing nor none: an unread check could fail. */
export function ciOfRead(
  checks: readonly Pick<PrCheck, 'state'>[],
  incomplete: boolean,
): CiState | null {
  const ci = ciOf(checks);
  return incomplete && ci !== 'failing' && ci !== 'pending' ? 'unknown' : ci;
}

/** A file the PR changes (base..head), from local git. */
export interface PrFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** A rename's path at base. */
  oldPath?: string;
  additions: number;
  deletions: number;
  /** Its blob id at head; null once deleted. What a viewed mark is checked against. */
  blob: string | null;
}

/** An issue linked to a PR: one it closes (GitHub), or a linked work item (ADO). */
export interface PrIssue {
  number: number;
  title: string;
  url: string;
}

/** What a forge offers beyond the shared model, so a caller asks the
 *  forge's facts instead of naming the forge. The same for every PR on it. */
export interface ForgeCapabilities {
  /** The reactions a comment takes, in the forge's order: GitHub's eight, ADO's like. */
  reactions: readonly PrReactionContent[];
  /** How a reply to a general comment posts: `quote` where the conversation
   *  isn't threaded (GitHub: a new comment quoting it), `thread` where each
   *  general comment is a thread (ADO). */
  generalReply: 'quote' | 'thread';
  /** What a task links to: GitHub issues or ADO work items. */
  linkedItems: 'issues' | 'workItems';
}

/** A PR's review: all its threads and general comments, with the commits its diff spans. */
export interface PrReview {
  provider: PrProvider;
  /** What its forge offers (see ForgeCapabilities). */
  capabilities: ForgeCapabilities;
  number: number;
  title: string;
  /** The PR's description, in Markdown. */
  body: string;
  url: string;
  /** GitHub refuses approve / request changes on your own PR. */
  viewerIsAuthor: boolean;
  /** You're asked to review it and haven't yet. */
  viewerIsRequestedReviewer: boolean;
  /** You're among its assignees; false on ADO, which has none. */
  viewerIsAssignee: boolean;
  /** You've left a comment on it: in a thread or its conversation. */
  viewerCommented: boolean;
  /** The verdicts this provider offers, in display order. */
  verdicts: PrVerdict[];
  /** Merge-base of the PR's base and head: the left side of its diff. */
  base: string;
  head: string;
  /** File threads, resolved or not. */
  threads: PrReviewThread[];
  /** General PR comments and review summaries, oldest first. */
  conversation: PrReviewComment[];
  /** The provider had more threads than were loaded. */
  partial?: boolean;
  author: string;
  /** The author's page on the forge; null where it has none (ADO). */
  authorUrl: string | null;
  /** When the PR was opened, ISO 8601; '' when the forge doesn't say. */
  createdAt: string;
  /** Its latest activity, ISO 8601: GitHub's `updatedAt`; on ADO the newest of
   *  its creation, close, iterations (pushes) and threads (comments, votes). */
  lastActivityAt: string;
  state: PrState;
  /** Branch names, without `refs/heads/`. */
  baseRef: string;
  headRef: string;
  /** Commits in base..head. */
  commits: number;
  /** Commits on the base branch's tip not in head; null when `origin/<baseRef>`
   *  can't be resolved locally. */
  behindBase: number | null;
  reviewers: PrReviewer[];
  /** The person's own latest review; null when they haven't reviewed it. */
  viewerReview: PrViewerReview | null;
  /** [] on ADO, which has none. */
  assignees: string[];
  /** The issues it closes (GitHub) or its linked work items (ADO). */
  issues: PrIssue[];
  checks: PrCheck[];
  /** Some of its checks couldn't be read: `checks` may be missing one (ADO, whose
   *  checks are two reads); false on GitHub. */
  checksIncomplete: boolean;
  files: PrFile[];
}

/** The fields of a PrReview that take local git: the merge-base its diff
 *  starts from, its files, its commit count and how far behind base it is. */
export type PrGitField = 'base' | 'files' | 'commits' | 'behindBase';

/** A review thread as its forge alone tells it: `isOutdated` is null where
 *  only local git can tell (ADO, whose `line` is then where ADO tracked it). */
export type PrDetailsThread = Omit<PrReviewThread, 'isOutdated'> & { isOutdated: boolean | null };

/** A PR's review as its forge alone tells it, read without a git call (the
 *  project's PR list): the git-derived fields aren't in the type, so they
 *  can't be read off it. `head` is the forge's head commit, which needn't be
 *  in any checkout. */
export type PrDetails = Omit<PrReview, PrGitField | 'threads'> & { threads: PrDetailsThread[] };

/** A task's draft summary for a PR: the review's PR-level comment. */
export interface PrReviewSummary {
  body: string;
  author: 'user' | 'agent';
  /** When it was last written; absent on a write. */
  updatedAt?: string;
}

/** Why a write to the PR failed. `scope`: the token can't write; `fix` says how to grant it. */
export type PrWriteError =
  | { kind: 'scope'; fix: string }
  | { kind: 'pending-review' }
  | { kind: 'other'; message: string };

/** The drafts that reached the PR (their rows are deleted), and the error that stopped the rest. */
export interface SubmitResult {
  postedDraftIds: string[];
  error?: PrWriteError;
  /** Line comments written on an older head of the PR, kept as drafts instead
   *  of being posted on code they weren't written about. */
  heldBackDraftIds?: string[];
}

export interface PullRequestInfo {
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  provider: 'github' | 'ado';
  /** The PR's last commit, to tell whether the branch has moved past it. */
  headSha?: string;
  /** Open PRs only; null when it has no checks, `unknown` when they couldn't be read. */
  ci?: CiState | null;
  /** Stands for its branch now (see relevantPrs); the others are its history. */
  current?: boolean;
}

/** A task's PRs as its badge shows them: those from its checkout's branch
 *  (`current` flagged), and those linked to the task (`task_prs`) that
 *  aren't among them, newest first; `linked` is null when they couldn't be
 *  read this time, for the renderer to keep the ones it had. */
export interface CheckoutPrs {
  prs: PullRequestInfo[];
  linked: PullRequestInfo[] | null;
}

/**
 * A pull request as surfaced by the "From PR" task quick-start. Unlike
 * PullRequestInfo (a per-branch lookup for the PR badge), this carries the
 * head branch + author needed to start a task on the PR. `number` is the gh
 * PR number / ADO pullRequestId; `headRefName` (the source, "from") and
 * `baseRefName` (the target, "against") are plain branch names (ADO's
 * refs/heads/ prefix already stripped).
 */
export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  author: string;
  headRefName: string;
  baseRefName: string;
  provider: 'github' | 'ado';
  /** Its head is in a fork: a same-named branch there isn't this repo's. */
  fromFork: boolean;
}

/** A relevant PR as the PRs view lists it: the listing's PR, plus what the
 *  forge answers in the same call. A fact the forge's listing doesn't carry
 *  is null (ADO lists no update time, line counts, threads or checks). */
export interface RelevantPr extends PullRequest {
  draft: boolean;
  /** ISO 8601. */
  updatedAt: string | null;
  additions: number | null;
  deletions: number | null;
  /** Its review threads: unresolved, and all. */
  threads: { open: number; total: number } | null;
  /** On ADO only where the listing asked for checks (`PrListFilter.checks`), else null. */
  ci: CiState | null;
  /** Where you stand on it; null when the forge couldn't say who you are. */
  viewer: PrViewerInvolvement | null;
  /** The issues it closes (GitHub) or its linked work items (ADO); null
   *  where the listing didn't ask (ADO, past its newest rows). */
  issues: PrIssue[] | null;
  /** Where its review stands (`shared/prVerdict`): GitHub's review decision
   *  or latest reviews, ADO's votes. Null with no one asked. */
  verdict: ReviewVerdict | null;
  /** A fork PR's head branch page on the fork; null for a same-repo PR or
   *  where the forge didn't say. */
  headUrl: string | null;
  /** How many commits it would merge; null where the listing didn't count
   *  them (ADO, past its newest rows). */
  commits: number | null;
  /** Its head commit; null where the forge didn't say. */
  headSha: string | null;
}

/** Where you stand on a listed PR. */
export interface PrViewerInvolvement {
  isAuthor: boolean;
  /** Among its assignees; always false on ADO, which has none. */
  isAssignee: boolean;
  /** Asked to review it, by name, and not yet reviewed; a team's or group's
   *  request doesn't count as you. */
  isRequestedReviewer: boolean;
}

/** The open PRs that matter to a task: opened from its branch, or into it
 *  (both empty on a detached HEAD, `branch` null), and those linked to the
 *  task (`task_prs`) that are neither. Each newest first. */
export interface RelevantPrs {
  branch: string | null;
  from: RelevantPr[];
  into: RelevantPr[];
  /** Null when the task's linked PRs couldn't be read this time. */
  linked: RelevantPr[] | null;
}

/** Where a checkout stands against a PR's head: HEAD is it, and the commits
 *  HEAD has that it lacks (`ahead`) and the other way round (`behind`). */
export interface CheckoutVsHead {
  atHead: boolean;
  ahead: number;
  behind: number;
}

/** Why a task's PRs couldn't be listed: an Azure DevOps project whose saved
 *  PAT it refused or Dash can't read (`reconnect`), one reached through the
 *  Azure CLI (no PAT saved), which has no login
 *  Azure DevOps takes (`az-signed-out`) or isn't installed (`az-missing`), a
 *  GitHub project whose GitHub CLI has no login (`gh-signed-out`) or isn't
 *  installed (`gh-missing`), or the forge failed (offline, a 5xx, gh
 *  failing), which says nothing about the PRs (`failed`). */
export type PrsUnreachable =
  | 'reconnect'
  | 'az-signed-out'
  | 'az-missing'
  | 'gh-signed-out'
  | 'gh-missing'
  | 'failed';

/** The reasons the person can act on, each naming its forge's fix: connect
 *  Azure DevOps again, sign a forge's CLI in or install it. */
export type ConnectionNeeded = Exclude<PrsUnreachable, 'failed'>;

/** A task's relevant PRs (null when the forge couldn't be asked) and the PR
 *  it is in review mode for (`task_review_targets`), or null. */
export interface TaskPrs {
  relevant: RelevantPrs | null;
  /** Why `relevant` is null; null when it isn't. */
  unreachable: PrsUnreachable | null;
  mode: PrRef | null;
}
