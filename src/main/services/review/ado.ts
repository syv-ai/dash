import { trimEnd } from '@shared/trimChars';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type {
  CiState,
  PrCheck,
  PullRequestInfo,
  PrIssue,
  PrReviewComment,
  PrDetailsThread,
  PrViewerInvolvement,
  PrViewerReview,
  PrReviewThread,
  PrState,
  PrVerdict,
  PrWriteError,
  RelevantPr,
} from '@shared/pr';
import { ciOfRead } from '@shared/pr';
import type { PrReaction, PrReactionContent } from '@shared/prReactions';
import type { PrReviewer } from '@shared/prVerdict';
import {
  AdoRequestError,
  adoProjectSegment,
  adoRequest,
  getAdoPullRequestChecks,
  getMyAdoId,
  adoPrListQuery,
  mapAdoPrList,
  mapAdoRelevantPrs,
  adoBuildIdOf,
  adoLogExcerpt,
  adoLogStartLine,
  adoTimelineFailure,
  isAdoAuthRefusal,
  adoAuthFailure,
} from '@main/services/forge';
import { FORGE_CAPABILITIES } from '@shared/forgeCapabilities';
import { connectionNeededFor } from '@shared/forgeConnection';
import { IpcError } from '@main/utils/errors';
import type { AdoChecksRead, FailedCheck } from '@main/services/forge';
import {
  ensureCommits,
  fetchOriginBranch,
  filesAtCommit,
  localDiffStat,
  preparePrBranch,
  runGit,
} from '@main/services/git';
import { adoForkBranchUrl, adoForkHead, fetchAdoForkHead } from './adoFork';
import { reviewVerdict } from '@shared/prVerdict';
import {
  isFileComment,
  isOnLines,
  type DiffCommentLines,
  type NoLines,
} from '@shared/diffComments';
import { caught, ExpectedError } from '@shared/caught';
import type { ForgeDetails, ForgeReview, PrContext, ForgeProvider } from './types';

const execFileAsync = promisify(execFile);

// ── Mapping (pure) ──────────────────────────────────────────

interface RawPosition {
  line?: number;
  offset?: number;
}
interface RawComment {
  id?: number;
  parentCommentId?: number;
  content?: string;
  commentType?: string;
  isDeleted?: boolean;
  publishedDate?: string;
  lastUpdatedDate?: string;
  /** `descriptor` is a subject descriptor: its prefix names the kind of identity. */
  author?: { id?: string; displayName?: string; descriptor?: string } | null;
  /** Who liked it (ADO's one reaction). */
  usersLiked?: { id?: string }[] | null;
}
interface RawThread {
  id?: number;
  lastUpdatedDate?: string;
  status?: string | null;
  isDeleted?: boolean;
  properties?: Record<string, unknown> | null;
  threadContext?: {
    filePath?: string;
    rightFileStart?: RawPosition | null;
    rightFileEnd?: RawPosition | null;
    leftFileStart?: RawPosition | null;
    leftFileEnd?: RawPosition | null;
  } | null;
  /** Where the thread was left (its iteration) and, once ADO tracked it onto
   *  a later one, where it was then (`trackingCriteria`'s orig* fields). */
  pullRequestThreadContext?: {
    iterationContext?: { firstComparingIteration?: number; secondComparingIteration?: number };
    trackingCriteria?: {
      origFilePath?: string;
      origRightFileStart?: RawPosition | null;
      origRightFileEnd?: RawPosition | null;
    } | null;
  } | null;
  comments?: RawComment[];
}
interface RawIteration {
  id?: number;
  createdDate?: string;
  updatedDate?: string;
  sourceRefCommit?: { commitId?: string };
  commonRefCommit?: { commitId?: string };
}
interface RawPr {
  pullRequestId?: number;
  title?: string;
  description?: string;
  status?: string;
  isDraft?: boolean;
  creationDate?: string;
  closedDate?: string;
  sourceRefName?: string;
  targetRefName?: string;
  createdBy?: { id?: string; displayName?: string } | null;
  reviewers?:
    | {
        id?: string;
        displayName?: string;
        vote?: number;
        isRequired?: boolean;
        hasDeclined?: boolean;
        /** A group (deprecated in the docs, still sent). */
        isContainer?: boolean;
      }[]
    | null;
  repository?: { project?: { id?: string } } | null;
  /** The target branch's tip ADO last merged the PR against. */
  lastMergeTargetCommit?: { commitId?: string } | null;
  /** The PR's head when ADO last merged it: its last pushed commit. */
  lastMergeSourceCommit?: { commitId?: string } | null;
}

export interface AdoRepoContext {
  organizationUrl: string;
  project: string;
  repository: string;
}

const RESOLVED = new Set(['fixed', 'wontFix', 'closed', 'byDesign']);
const ADO_VERDICTS: PrVerdict[] = [
  'comment',
  'approve',
  'approve_with_suggestions',
  'wait_for_author',
  'reject',
];

const list = <T>(v: unknown): T[] =>
  Array.isArray(v)
    ? v
    : Array.isArray((v as { value?: unknown })?.value)
      ? (v as { value: T[] }).value
      : [];

/** The latest iteration: the diff ADO shows, and the one threads are tracked onto. */
export function latestIteration(iterations: unknown): {
  id: number;
  head: string;
  base: string;
} {
  const its = list<RawIteration>(iterations).filter((i) => typeof i.id === 'number');
  if (its.length === 0) throw new ExpectedError('The pull request has no iterations');
  const last = its.reduce((a, b) => (b.id! > a.id! ? b : a));
  const head = last.sourceRefCommit?.commitId;
  const base = last.commonRefCommit?.commitId;
  if (!head || !base)
    throw new ExpectedError("The pull request's latest iteration names no commits");
  return { id: last.id!, head, base };
}

const prUrl = (ctx: AdoRepoContext, id: number) =>
  `${trimEnd(ctx.organizationUrl, '/')}/${ctx.project}/_git/${ctx.repository}/pullrequest/${id}`;

/** The newest of `dates` (ISO 8601), as given; '' when none parses. */
export function newestDate(dates: readonly (string | null | undefined)[]): string {
  let best = '';
  let bestAt = -Infinity;
  for (const d of dates) {
    const at = d ? Date.parse(d) : NaN;
    if (at > bestAt) [best, bestAt] = [d!, at];
  }
  return best;
}

/** ADO keeps no "updated" date on a PR: its latest activity is the newest of
 *  its creation and close, its iterations (pushes) and every thread and
 *  comment, ADO's own (votes, reviewer changes) included. */
function lastActivity(pr: RawPr, iterations: unknown, threads: unknown): string {
  return newestDate([
    pr.creationDate,
    pr.closedDate,
    ...list<RawIteration>(iterations).flatMap((i) => [i.createdDate, i.updatedDate]),
    ...list<RawThread>(threads).flatMap((t) => [
      t.lastUpdatedDate,
      ...(t.comments ?? []).flatMap((c) => [c.publishedDate, c.lastUpdatedDate]),
    ]),
  ]);
}

const branchName = (ref: string | undefined) => (ref ?? '').replace(/^refs\/heads\//, '');

function stateFrom(pr: RawPr): PrState {
  if (pr.status === 'completed') return 'merged';
  if (pr.status === 'abandoned') return 'closed';
  return pr.isDraft ? 'draft' : 'open';
}

/** A `git/pullrequests` entry as a branch's PR (see `ForgeProvider.prsFrom`),
 *  with `ci` the open PR's checks as one state. */
export function adoBranchPrFrom(
  raw: unknown,
  ctx: AdoRepoContext,
  ci: PullRequestInfo['ci'] = null,
): PullRequestInfo {
  const pr = (raw ?? {}) as RawPr;
  const state = stateFrom(pr);
  const number = pr.pullRequestId ?? 0;
  return {
    number,
    title: pr.title ?? '',
    url: prUrl(ctx, number),
    state: state === 'draft' ? 'open' : state,
    provider: 'ado',
    headSha: pr.lastMergeSourceCommit?.commitId,
    ci: state === 'merged' || state === 'closed' ? null : ci,
  };
}

// A reviewer's vote: 10 approved, 5 with suggestions, 0 none yet, -5 waiting, -10 rejected.
/** How many commits a PR's commits answer lists; null when it lists none. */
function adoCommitCount(res: unknown): number | null {
  const value = (res as { value?: unknown } | null)?.value;
  return Array.isArray(value) ? value.length : null;
}

const VOTE_STATES: Record<number, PrViewerReview['state']> = {
  10: 'approved',
  5: 'approved_with_suggestions',
  [-5]: 'waiting',
  [-10]: 'rejected',
};

const reviewersFrom = (pr: RawPr): PrReviewer[] =>
  (pr.reviewers ?? []).map((r) => ({
    name: r.displayName || 'Unknown',
    url: null,
    state: VOTE_STATES[r.vote ?? 0] ?? 'pending',
    ...(r.isRequired ? { required: true as const } : {}),
    ...(r.hasDeclined ? { declined: true as const } : {}),
    ...(r.isContainer ? { group: true as const } : {}),
  }));

/** The viewer's vote as their review: dated by its newest VoteUpdate thread,
 *  stale once a push came after it (ADO may reset votes on a push). */
export function adoViewerReview(
  pr: RawPr,
  iterations: unknown,
  threads: unknown,
  me: string,
): PrViewerReview | null {
  const vote = me ? (pr.reviewers ?? []).find((r) => r.id === me)?.vote : undefined;
  const state = vote ? VOTE_STATES[vote] : undefined;
  if (!state) return null;
  const at = list<RawThread>(threads)
    .filter((t) => threadType(t) === 'VoteUpdate')
    .flatMap((t) => t.comments ?? [])
    .filter((c) => c.author?.id === me && c.publishedDate)
    .map((c) => c.publishedDate!)
    .sort()
    .pop();
  const stale =
    !!at && list<RawIteration>(iterations).some((i) => !!i.createdDate && i.createdDate > at);
  return { state, at: at ?? '', stale };
}

/** A thread's `CodeReviewThreadType` (VoteUpdate, RefUpdate, …); '' for a person's. */
function threadType(t: RawThread): string {
  const v = t.properties?.CodeReviewThreadType;
  if (typeof v === 'string') return v;
  const inner = (v as { $value?: unknown } | null | undefined)?.$value;
  return typeof inner === 'string' ? inner : '';
}

/** A comment's likes as its one reaction; none when no one liked it. `me`
 *  is the viewer's identity id ('' when unknown). */
export function adoLikes(c: Pick<RawComment, 'usersLiked'>, me: string): PrReaction[] {
  const users = (c.usersLiked ?? []).filter((u) => !!u);
  if (users.length === 0) return [];
  return [
    { content: 'LIKE', count: users.length, viewerReacted: !!me && users.some((u) => u.id === me) },
  ];
}

/** A service identity (a build service, `svc.`) or a service principal (an
 *  app, `s2s.`); a person's is `aad.` or `msa.`. */
const SERVICE_IDENTITY = /^(svc|s2s)\./;

/** One comment of thread `tid`, linked to where ADO shows the thread. */
const commentFrom = (c: RawComment, tid: string, threadUrl: string, me = ''): PrReviewComment => ({
  id: `${tid}:${c.id ?? ''}`,
  author: c.author?.displayName || 'Unknown',
  // ADO has no profile page to link a person to.
  authorUrl: null,
  body: c.content ?? '',
  createdAt: c.publishedDate ?? '',
  url: threadUrl,
  reactions: adoLikes(c, me),
  byViewer: !!me && c.author?.id === me,
  byBot: SERVICE_IDENTITY.test(c.author?.descriptor ?? ''),
});

const threadUrl = (url: string, t: RawThread) =>
  `${url}?_a=${t.threadContext ? 'files' : 'overview'}&discussionId=${t.id ?? ''}`;

/** The comment a reply hangs off: the thread's first (ADO's replies are flat under it). */
export function adoRootCommentId(thread: unknown): number {
  const comments = ((thread as RawThread | null)?.comments ?? []).filter(
    (c) => typeof c.id === 'number',
  );
  const roots = comments.filter((c) => !c.parentCommentId);
  const ids = (roots.length > 0 ? roots : comments).map((c) => c.id!);
  if (ids.length === 0) throw new ExpectedError('The thread has no comment to reply to');
  return Math.min(...ids);
}

/** A person's thread, not one ADO writes about pushes, votes, reviewers or policies. */
const isHumanThread = (t: RawThread) =>
  !t.isDeleted &&
  !t.properties?.CodeReviewThreadType &&
  (t.comments ?? []).some((c) => c.commentType !== 'system' && !c.isDeleted);

/** Where `me` (an ADO identity id) stands on a PR: its author, or on its
 *  reviewer list without a vote (a vote adds you to the list too, so being
 *  on it alone doesn't mean you were asked); ADO has no assignees. A group's
 *  request isn't you. Null without an id. */
function adoViewerOn(pr: unknown, me: string): PrViewerInvolvement | null {
  if (!me) return null;
  const p = (pr ?? {}) as RawPr;
  return {
    isAuthor: p.createdBy?.id === me,
    isAssignee: false,
    isRequestedReviewer: (p.reviewers ?? []).some((r) => r.id === me && !r.vote),
  };
}

/** A listed PR's row facts from its threads; ADO's own push and vote threads
 *  count toward its latest activity, so a push does. */
export function adoRowFacts(
  pr: unknown,
  threads: unknown,
): { updatedAt: string | null; threads: { open: number; total: number } } {
  const human = list<RawThread>(threads).filter(isHumanThread);
  return {
    updatedAt: lastActivity((pr ?? {}) as RawPr, [], threads) || null,
    threads: {
      open: human.filter((t) => !RESOLVED.has(t.status ?? '')).length,
      total: human.length,
    },
  };
}

/** Where a thread on the PR's side was left, when that was before the latest
 *  iteration: the commit it was left on, and its path and lines there. */
export interface ThreadOrigin {
  threadId: string;
  commit: string;
  /** Its path in `commit`, and at head (they differ once the file moved). */
  path: string;
  headPath: string;
  start: number;
  end: number;
}

/** Origins of the right-side threads left on an iteration before `latest`:
 *  ADO's `trackingCriteria` once it tracked a thread on, else its context as
 *  left. A thread whose iteration isn't listed is left out. */
export function adoThreadOrigins(
  threads: unknown,
  iterations: unknown,
  latest: number,
): ThreadOrigin[] {
  const commits = new Map(
    list<RawIteration>(iterations).map((i) => [i.id, i.sourceRefCommit?.commitId ?? '']),
  );
  return list<RawThread>(threads).flatMap((t) => {
    const where = t.threadContext;
    const left = t.pullRequestThreadContext?.iterationContext?.secondComparingIteration;
    if (!where?.rightFileStart || !left || left >= latest || !isHumanThread(t)) return [];
    const commit = commits.get(left);
    const tracked = t.pullRequestThreadContext?.trackingCriteria;
    const start = (tracked?.origRightFileStart ?? where.rightFileStart).line;
    const end = (tracked?.origRightFileEnd ?? where.rightFileEnd ?? where.rightFileStart).line;
    const headPath = (where.filePath ?? '').replace(/^\/+/, '');
    const path = (tracked?.origFilePath ?? where.filePath ?? '').replace(/^\/+/, '');
    if (!commit || !path || !start) return [];
    return [{ threadId: String(t.id ?? ''), commit, path, headPath, start, end: end ?? start }];
  });
}

/** Whether `git diff -U0 <from> <to>` changed any of `from`'s lines
 *  `start`–`end`. Lines that only moved aren't changed, as GitHub reads an
 *  outdated comment. */
export function linesChanged(diff: string, start: number, end: number): boolean {
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm)) {
    const at = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0 ? at >= start && at < end : at <= end && at + count - 1 >= start) return true;
  }
  return false;
}

/** The paths (without ADO's leading '/') that threads sit on. */
export function threadPaths(threads: unknown): string[] {
  const paths = list<RawThread>(threads)
    .map((t) => t.threadContext?.filePath?.replace(/^\/+/, ''))
    .filter((p): p is string => !!p);
  return [...new Set(paths)];
}

/** The work items of a `wit/workitems?ids=…&fields=System.Title` answer, as
 *  the PR's issues, each linked to its page. */
function adoIssuesFrom(items: unknown, ctx: AdoRepoContext): PrIssue[] {
  const org = trimEnd(ctx.organizationUrl, '/');
  return list<{ id?: number; fields?: { 'System.Title'?: string } }>(
    (items as { value?: unknown } | null)?.value,
  ).flatMap((w) =>
    typeof w.id === 'number'
      ? [
          {
            number: w.id,
            title: w.fields?.['System.Title'] ?? '',
            url: `${org}/${encodeURIComponent(ctx.project)}/_workitems/edit/${w.id}`,
          },
        ]
      : [],
  );
}

/** What ADO tells of a pull request (see `adoDetailsFrom`). */
export interface AdoRawPr {
  pr: unknown;
  iterations: unknown;
  threads: unknown;
  me: string;
  checks: PrCheck[];
  /** Some of its checks couldn't be read; false when not given. */
  checksIncomplete?: boolean;
  /** Its linked work items; none when not given. */
  issues?: PrIssue[];
}

/** What local git tells of an ADO pull request's threads (see `adoReviewFrom`). */
export interface AdoGitFacts {
  filesAtHead: ReadonlySet<string>;
  /** Threads whose lines have changed since they were left (see
   *  `adoThreadOrigins`, `linesChanged`); none when not given. */
  changedSince?: ReadonlySet<string>;
}

/** The details of an ADO PR: threads fetched with `$iteration=N&$baseIteration=0`,
 *  so positions track onto the latest diff, ADO's bookkeeping threads left out.
 *  ADO has no "outdated" flag (only local git can tell, `adoReviewFrom`), so
 *  each thread's is null here. */
export function adoDetailsFrom(raw: AdoRawPr, ctx: AdoRepoContext): ForgeDetails {
  const pr = (raw.pr ?? {}) as RawPr;
  const number = pr.pullRequestId ?? 0;
  const viewer = adoViewerOn(pr, raw.me);
  const { head } = latestIteration(raw.iterations);
  const url = prUrl(ctx, number);
  const threads: PrDetailsThread[] = [];
  const conversation: PrReviewComment[] = [];

  for (const t of list<RawThread>(raw.threads).filter(isHumanThread)) {
    const tid = String(t.id ?? '');
    const where = t.threadContext;
    const comments = (t.comments ?? [])
      .filter((c) => c.commentType !== 'system' && !c.isDeleted)
      .map((c) => commentFrom(c, tid, threadUrl(url, t), raw.me));
    if (!where) {
      conversation.push(...comments);
      continue;
    }
    const path = (where.filePath ?? '').replace(/^\/+/, '');
    const right = where.rightFileStart ? 'RIGHT' : where.leftFileStart ? 'LEFT' : null;
    const start = right === 'RIGHT' ? where.rightFileStart : where.leftFileStart;
    const end = (right === 'RIGHT' ? where.rightFileEnd : where.leftFileEnd) ?? start;
    const line = right ? (end?.line ?? null) : null;
    threads.push({
      id: tid,
      path,
      line,
      startLine: line !== null && start?.line && start.line !== line ? start.line : null,
      side: right === 'LEFT' ? 'LEFT' : 'RIGHT',
      isOutdated: null,
      resolved: RESOLVED.has(t.status ?? ''),
      comments,
    });
  }
  conversation.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    provider: 'ado',
    number,
    title: pr.title ?? '',
    body: pr.description ?? '',
    url,
    viewerIsAuthor: viewer?.isAuthor ?? false,
    viewerIsRequestedReviewer: viewer?.isRequestedReviewer ?? false,
    viewerIsAssignee: false,
    viewerCommented:
      !!raw.me &&
      list<RawThread>(raw.threads)
        .filter(isHumanThread)
        .some((t) =>
          (t.comments ?? []).some(
            (c) => c.commentType !== 'system' && !c.isDeleted && c.author?.id === raw.me,
          ),
        ),
    verdicts: ADO_VERDICTS,
    head,
    threads,
    conversation,
    author: pr.createdBy?.displayName || 'Unknown',
    authorUrl: null,
    createdAt: pr.creationDate ?? '',
    lastActivityAt: lastActivity(pr, raw.iterations, raw.threads),
    state: stateFrom(pr),
    baseRef: branchName(pr.targetRefName),
    headRef: branchName(pr.sourceRefName),
    reviewers: reviewersFrom(pr),
    viewerReview: adoViewerReview(pr, raw.iterations, raw.threads, raw.me),
    assignees: [],
    issues: raw.issues ?? [],
    checks: raw.checks,
    checksIncomplete: raw.checksIncomplete ?? false,
  };
}

/** An ADO PR's ForgeReview: a thread is outdated, as on GitHub, once its file
 *  is gone at head or its lines changed since it was left; then it has no line. */
export function adoReviewFrom(raw: AdoRawPr & AdoGitFacts, ctx: AdoRepoContext): ForgeReview {
  const details = adoDetailsFrom(raw, ctx);
  const threads = details.threads.map(
    (t): PrReviewThread =>
      !raw.filesAtHead.has(t.path) || !!raw.changedSince?.has(t.id)
        ? { ...t, isOutdated: true, line: null, startLine: null }
        : { ...t, isOutdated: false },
  );
  return { ...details, base: latestIteration(raw.iterations).base, threads };
}

// ── Requests (pure) ─────────────────────────────────────────

// CommentThreadStatus: 1 active, 4 closed. CommentType: 1 text.
const ACTIVE = 1;
const CLOSED = 4;
const TEXT = 1;

/** Where a new thread sits: lines `startLine`–`endLine` of the PR's (right)
 *  side, with the length of the last of them, or the file as a whole. */
export type AdoThreadAnchor = (DiffCommentLines & { lastLineLength: number }) | NoLines;

/** A new thread on lines of the PR's (right) side, or on the file as a whole
 *  (a thread context with no positions). */
export function adoThreadBody(
  c: { path: string; body: string } & AdoThreadAnchor,
  at: { iteration: number; changeTrackingId?: number },
): Record<string, unknown> {
  const filePath = `/${c.path.replace(/^\/+/, '')}`;
  return {
    comments: [{ parentCommentId: 0, content: c.body, commentType: TEXT }],
    status: ACTIVE,
    threadContext: isFileComment(c)
      ? { filePath }
      : {
          filePath,
          rightFileStart: { line: c.startLine, offset: 1 },
          // ADO's own whole-line comments end one past the last character.
          rightFileEnd: { line: c.endLine, offset: c.lastLineLength + 1 },
        },
    ...(at.changeTrackingId !== undefined
      ? {
          pullRequestThreadContext: {
            changeTrackingId: at.changeTrackingId,
            iterationContext: {
              firstComparingIteration: at.iteration,
              secondComparingIteration: at.iteration,
            },
          },
        }
      : {}),
  };
}

/** A reply under `parentCommentId`, the thread's first comment (see adoRootCommentId). */
export const adoReplyBody = (body: string, parentCommentId: number) => ({
  content: body,
  parentCommentId,
  commentType: TEXT,
});

/** The review summary: a general thread, closed, since it asks nothing of anyone
 *  (an active one would hold up repos that require every comment resolved). */
export const adoSummaryBody = (body: string) => ({
  comments: [{ parentCommentId: 0, content: body, commentType: TEXT }],
  status: CLOSED,
});

/** The thread and comment of a comment id (`thread:comment`, as
 *  `commentFrom` makes it); throws on anything else. */
export function adoCommentRef(commentId: string): { threadId: string; commentId: string } {
  const [tid, cid, ...rest] = commentId.split(':');
  if (!tid || !cid || rest.length > 0 || !/^\d+$/.test(tid) || !/^\d+$/.test(cid))
    throw new ExpectedError(`Not an Azure DevOps comment id: ${commentId}`);
  return { threadId: tid, commentId: cid };
}

/** Like (`on`) or unlike a comment (see `adoCommentRef`) under the PR at `prPath`. */
export function adoLikeRequest(
  prPath: string,
  commentId: string,
  on: boolean,
): { path: string; method: 'PUT' | 'DELETE' } {
  const ref = adoCommentRef(commentId);
  return {
    path: `${prPath}/threads/${ref.threadId}/comments/${ref.commentId}/likes`,
    method: on ? 'PUT' : 'DELETE',
  };
}

const VOTES: Partial<Record<PrVerdict, number>> = {
  approve: 10,
  approve_with_suggestions: 5,
  wait_for_author: -5,
  reject: -10,
};

/** The reviewer vote for a verdict; null for a plain comment (no vote cast). */
export const adoVote = (verdict: PrVerdict): number | null => VOTES[verdict] ?? null;

/** path (no leading '/') → changeTrackingId, from the pages of an iteration's changes. */
export function changeTrackingIds(pages: unknown[]): Map<string, number> {
  const ids = new Map<string, number>();
  for (const page of pages) {
    const entries = (page as { changeEntries?: unknown })?.changeEntries;
    for (const e of Array.isArray(entries) ? entries : []) {
      const path = (e as { item?: { path?: string } }).item?.path;
      const id = (e as { changeTrackingId?: unknown }).changeTrackingId;
      if (path && typeof id === 'number') ids.set(path.replace(/^\/+/, ''), id);
    }
  }
  return ids;
}

/** The PrWriteError for a failed ADO write. */
export function adoWriteError(err: unknown): PrWriteError {
  if (err instanceof AdoRequestError && isAdoAuthRefusal(err)) {
    return {
      kind: 'scope',
      fix:
        err.auth === 'az'
          ? 'Sign in with az login as someone who can write to this repository, or use a personal access token with "Code (Read & write)"'
          : 'Give the PAT "Code (Read & write)" in Azure DevOps → User settings → Personal access tokens',
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { kind: 'other', message: message.split('\n').find((l) => l.trim()) ?? 'unknown error' };
}

// ── The adapter ─────────────────────────────────────────────

export interface AdoDeps {
  request: typeof adoRequest;
  getMyId: (config: NonNullable<PrContext['ado']>) => Promise<string>;
  ensureCommits: typeof ensureCommits;
  filesAtCommit: typeof filesAtCommit;
  showFile: (cwd: string, sha: string, path: string) => Promise<string>;
  /** The PR's CI checks as far as they read (`getAdoPullRequestChecks`); `projectId`
   *  is the ADO project's id, which policy evaluations need. */
  checks: (
    ado: NonNullable<PrContext['ado']>,
    number: number,
    projectId: string | undefined,
  ) => Promise<AdoChecksRead>;
  /** Put origin's `branch` on its local branch, tracking it (see `fetchOriginBranch`). */
  fetchBranch: (cwd: string, branch: string) => Promise<void>;
  /** Put a fork PR's head on local branch `branch` (see `fetchAdoForkHead`). */
  fetchForkHead: typeof fetchAdoForkHead;
  /** Lines added and deleted from `base`'s merge-base with `head` to `head`,
   *  from local git; null unless both are in the checkout (nothing is fetched). */
  diffStat: typeof localDiffStat;
  /** `git diff -U0 -M <from> <to> -- <paths>` in the checkout at `cwd`: a
   *  file's hunks against its path in `from`, followed through a move. */
  diffHunks: (cwd: string, from: string, to: string, paths: string[]) => Promise<string>;
}

const defaultDeps: AdoDeps = {
  request: adoRequest,
  getMyId: getMyAdoId,
  ensureCommits,
  filesAtCommit,
  showFile: async (cwd, sha, path) =>
    (
      await execFileAsync('git', ['show', `${sha}:${path}`], {
        cwd,
        timeout: 15_000,
        maxBuffer: 32 * 1024 * 1024,
      })
    ).stdout,
  checks: (ado, number, projectId) =>
    getAdoPullRequestChecks(ado, ado.repository, number, projectId),
  fetchBranch: (cwd, branch) => fetchOriginBranch(cwd, branch),
  fetchForkHead: fetchAdoForkHead,
  diffStat: localDiffStat,
  diffHunks: (cwd, from, to, paths) =>
    runGit(cwd, ['diff', '-U0', '-M', '--no-color', from, to, '--', ...paths], 15_000),
};

/** How many of a listing's PRs get their row facts, newest first, and how
 *  many PRs are asked about at once: each costs up to five calls (threads,
 *  policy evaluations, statuses, work item links and their titles). */
const ROW_FACTS_LIMIT = 10;
const ROW_FACTS_CONCURRENCY = 4;
/** How long a PR's row facts are reused before they're asked again. */
const ROW_FACTS_TTL_MS = 60_000;

function adoOf(ctx: PrContext): NonNullable<PrContext['ado']> {
  if (!ctx.ado) throw new ExpectedError('Azure DevOps not configured');
  return ctx.ado;
}

const repoContext = (ado: NonNullable<PrContext['ado']>): AdoRepoContext => ({
  organizationUrl: ado.organizationUrl,
  project: ado.project,
  repository: ado.repository,
});

/** A listing's (or Fix CI's) read, with ADO refusing the PAT thrown as `AdoUnauthorizedError`:
 *  what the PR views offer to reconnect on. Writes keep `AdoRequestError`
 *  for `adoWriteError`'s scope fix. */
const listingRead = <T>(read: Promise<T>): Promise<T> =>
  read.catch((err: unknown) => {
    throw adoAuthFailure(err);
  });

/** The credential refused outright: a 401, the sign-in page (a 203 or HTML), or an Azure
 *  CLI with no login to give. A JSON 403 is not: it is about the one resource read. */
const credentialRefused = (err: unknown): boolean =>
  err instanceof AdoRequestError
    ? err.status === 401 || err.status === 203 || /text\/html/i.test(err.contentType ?? '')
    : err instanceof IpcError && connectionNeededFor(err.code) !== null;

/** A listing's answer to an open PR's checks: what was read rolled up (`ciOfRead`), so
 *  the branch's other PRs still show when a part couldn't be. A refused credential fails
 *  the listing instead, as it fails the listing's own read (`listingRead`): what the PR
 *  views offer to reconnect on. */
const listedCi = (read: AdoChecksRead): CiState | null => {
  if (read.incomplete && credentialRefused(read.reason)) throw adoAuthFailure(read.reason);
  return ciOfRead(read.checks, read.incomplete);
};

const repoPath = (ado: NonNullable<PrContext['ado']>) =>
  `${adoProjectSegment(ado)}/_apis/git/repositories/${encodeURIComponent(ado.repository)}`;

export function makeAdoProvider(deps: AdoDeps = defaultDeps): ForgeProvider {
  const prPath = (ctx: PrContext, n: number) => `${repoPath(adoOf(ctx))}/pullRequests/${n}`;
  /** Organizations whose missing id was warned of: once a run each, not every reload. */
  const warnedNoId = new Set<string>();

  /** What a failed Azure Pipelines build tells of its failure. A detail ADO
   *  won't give becomes a notice; the build's failure never fails the report. */
  const buildFailure = async (
    ado: NonNullable<PrContext['ado']>,
    buildId: number,
  ): Promise<Partial<FailedCheck>> => {
    const at = `${adoProjectSegment(ado)}/_apis/build/builds/${buildId}`;
    const [build, timeline] = await Promise.allSettled([
      deps.request(ado, at),
      deps.request(ado, `${at}/timeline`),
    ]);
    const b =
      build.status === 'fulfilled'
        ? ((build.value ?? {}) as { result?: string; definition?: { name?: string } })
        : {};
    if (timeline.status === 'rejected') {
      return {
        workflow: b.definition?.name ?? '',
        notice: 'The build timeline could not be fetched; open the link.',
      };
    }
    const failure = adoTimelineFailure(timeline.value);
    let log: string | undefined;
    let notice: string | undefined;
    if (failure.logId !== null) {
      try {
        const logs = await deps.request(ado, `${at}/logs`);
        const start = adoLogStartLine(logs, failure.logId);
        const text = await deps.request(ado, `${at}/logs/${failure.logId}?startLine=${start}`, {
          responseType: 'text',
        });
        log = typeof text === 'string' ? adoLogExcerpt(text) : undefined;
      } catch (err) {
        caught('adoReview.taskLog', err);
        notice = 'The task log could not be fetched (it may have been deleted); open the link.';
      }
    }
    // A build policy reads failing once its build expires (the target moved
    // on), though that build may have passed.
    if (b.result === 'succeeded' && failure.failedSteps.length === 0) {
      notice = 'This build passed but has expired (the target branch moved on); queue it again.';
    }
    return {
      ...(b.result ? { state: b.result } : {}),
      workflow: b.definition?.name ?? '',
      failedSteps: failure.failedSteps,
      annotations: failure.annotations,
      log,
      notice,
    };
  };

  /** The PR's failing checks: each build policy's build with what its
   *  timeline and log tell (see `buildFailure`); a status another service
   *  posted, with its link. A read that couldn't be completed and showed no
   *  failure fails: there is nothing to work on, and an unread check may be failing. */
  const adoFailedChecks = async (
    ctx: PrContext,
    number: number,
  ): Promise<{ checks: FailedCheck[]; incomplete: boolean }> => {
    const ado = adoOf(ctx);
    const pr = (await deps.request(ado, prPath(ctx, number))) as RawPr | null;
    const read = await deps.checks(ado, number, pr?.repository?.project?.id);
    const failing = read.checks.filter((c) => c.state === 'failing');
    if (read.incomplete && failing.length === 0) throw read.reason;
    const checks = await Promise.all(
      failing.map(async (c): Promise<FailedCheck> => {
        const check = {
          name: c.name,
          state: 'failed',
          workflow: '',
          link: c.url ?? '',
          description: '',
        };
        const buildId = adoBuildIdOf(c.url);
        if (buildId === null) {
          return { ...check, notice: 'Not an Azure Pipelines build; see the link.' };
        }
        return { ...check, ...(await buildFailure(ado, buildId)) };
      }),
    );
    return { checks, incomplete: read.incomplete };
  };

  /** The threads whose lines changed between their commit and `head`. A commit
   *  that can't be fetched (force-pushed away) or a failed diff leaves its
   *  threads as they were. */
  const changedThreads = async (
    cwd: string,
    origins: ThreadOrigin[],
    head: string,
  ): Promise<Set<string>> => {
    const changed = new Set<string>();
    const commits = [...new Set(origins.map((o) => o.commit))];
    const present = new Set(
      (
        await Promise.all(
          commits.map((c) =>
            deps.ensureCommits(cwd, [c]).then(
              () => c,
              () => null,
            ),
          ),
        )
      ).filter((c): c is string => !!c),
    );
    const diffs = new Map<string, Promise<string>>();
    await Promise.all(
      origins
        .filter((o) => present.has(o.commit))
        .map(async (o) => {
          const paths = [...new Set([o.path, o.headPath])];
          const key = `${o.commit}\0${paths.join('\0')}`;
          if (!diffs.has(key))
            diffs.set(
              key,
              deps.diffHunks(cwd, o.commit, head, paths).catch((err: unknown) => {
                caught('adoReview.diffHunks', err);
                return '';
              }),
            );
          if (linesChanged(await diffs.get(key)!, o.start, o.end)) changed.add(o.threadId);
        }),
    );
    return changed;
  };

  /** The linked work items of the PR at `at` with their titles; rejects
   *  when ADO won't say (a token without work-item read). */
  const workItems = async (ado: NonNullable<PrContext['ado']>, at: string): Promise<PrIssue[]> => {
    const refs = (await deps.request(ado, `${at}/workitems`)) as {
      value?: { id?: string | number }[];
    } | null;
    const ids = (refs?.value ?? [])
      .map((r) => Number(r.id))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 50);
    if (ids.length === 0) return [];
    const items = await deps.request(
      ado,
      `${adoProjectSegment(ado)}/_apis/wit/workitems?ids=${ids.join(',')}&fields=System.Title`,
    );
    return adoIssuesFrom(items, repoContext(ado));
  };

  /** What ADO tells of PR `number`: the PR, its iterations, its threads
   *  tracked onto the latest, your id, its checks and its work items. */
  const fetchPr = async (ctx: PrContext, number: number): Promise<AdoRawPr> => {
    const ado = adoOf(ctx);
    const at = prPath(ctx, number);
    const [pr, iterations, me] = await Promise.all([
      deps.request(ado, at),
      deps.request(ado, `${at}/iterations`),
      // Without your id the PR still reads, but nothing in it is marked yours.
      deps.getMyId(ado).catch((e: unknown) => {
        if (!warnedNoId.has(ado.organizationUrl)) {
          warnedNoId.add(ado.organizationUrl);
          caught('adoReview.myId', e, 'your Azure DevOps id was not read');
        }
        return '';
      }),
    ]);
    const { id } = latestIteration(iterations);
    const [threads, read, issues] = await Promise.all([
      deps.request(ado, `${at}/threads?$iteration=${id}&$baseIteration=0`),
      deps.checks(ado, number, (pr as RawPr | null)?.repository?.project?.id),
      // Never fails the read: none when ADO won't say.
      workItems(ado, at).catch((err: unknown): PrIssue[] => {
        caught('adoReview.workItems', err);
        return [];
      }),
    ]);
    return {
      pr,
      iterations,
      threads,
      me,
      checks: read.checks,
      checksIncomplete: read.incomplete,
      issues,
    };
  };

  const rowFactsCache = new Map<string, { at: number; facts: Promise<Partial<RelevantPr>> }>();

  /** What ADO's PR list leaves out of a row, a few calls per PR; whatever
   *  can't be read stays null. Its checks only `withChecks` (the caller's
   *  `PrListFilter.checks`), as they cost a read of their own. Reused for a
   *  minute per PR and head; a row read with its checks answers one without. */
  const rowFacts = (
    ctx: PrContext,
    pr: RawPr,
    withChecks: boolean,
  ): Promise<Partial<RelevantPr>> => {
    const ado = adoOf(ctx);
    const id = pr.pullRequestId ?? 0;
    const head = pr.lastMergeSourceCommit?.commitId ?? '';
    const row = `${ado.organizationUrl}|${ado.repository}|${id}|${head}`;
    const cached = (k: string) => {
      const hit = rowFactsCache.get(k);
      return hit && Date.now() - hit.at < ROW_FACTS_TTL_MS ? hit.facts : null;
    };
    const key = withChecks ? `${row}|checks` : row;
    const hit = cached(`${row}|checks`) ?? cached(key);
    if (hit) return hit;
    const facts = (async (): Promise<Partial<RelevantPr>> => {
      const at = `${repoPath(ado)}/pullRequests/${id}`;
      const [threads, checks, issues, lines, commits] = await Promise.allSettled([
        deps.request(ado, `${at}/threads`),
        withChecks ? deps.checks(ado, id, pr.repository?.project?.id) : null,
        workItems(ado, at),
        deps.diffStat(ctx.cwd, pr.lastMergeTargetCommit?.commitId ?? '', head),
        deps.request(ado, `${at}/commits?$top=1000`),
      ]);
      const stat = lines.status === 'fulfilled' ? lines.value : null;
      return {
        ...(threads.status === 'fulfilled' ? adoRowFacts(pr, threads.value) : {}),
        ...(checks.status === 'fulfilled' && checks.value
          ? { ci: ciOfRead(checks.value.checks, checks.value.incomplete) }
          : {}),
        ...(issues.status === 'fulfilled' ? { issues: issues.value } : {}),
        ...(stat ? stat : {}),
        ...(commits.status === 'fulfilled' ? { commits: adoCommitCount(commits.value) } : {}),
      };
    })();
    for (const [k, v] of rowFactsCache) {
      if (Date.now() - v.at >= ROW_FACTS_TTL_MS) rowFactsCache.delete(k);
    }
    rowFactsCache.set(key, { at: Date.now(), facts });
    return facts;
  };

  const reply: ForgeProvider['reply'] = async (ctx, number, threadId, body) => {
    const ado = adoOf(ctx);
    const at = `${prPath(ctx, number)}/threads/${threadId}`;
    const thread = (await deps.request(ado, at)) as RawThread;
    const posted = (await deps.request(ado, `${at}/comments`, {
      method: 'POST',
      body: adoReplyBody(body, adoRootCommentId(thread)),
    })) as RawComment;
    return {
      ...commentFrom(posted, threadId, threadUrl(prUrl(repoContext(ado), number), thread)),
      byViewer: true,
    };
  };

  /** The PRs `numbers` names, one GET each, in any state; one ADO hasn't got is left out. */
  const prsNumbered = async (ctx: PrContext, numbers: readonly number[]): Promise<RawPr[]> => {
    const found = await Promise.all(
      numbers.map((n) =>
        listingRead(
          deps.request(adoOf(ctx), prPath(ctx, n)).catch((err: unknown) => {
            if (err instanceof AdoRequestError && err.status === 404) return null;
            throw err;
          }),
        ),
      ),
    );
    return found.filter((pr): pr is RawPr => !!pr && typeof pr === 'object');
  };

  return {
    capabilities: FORGE_CAPABILITIES.ado,

    async prsFrom(ctx, branch) {
      const ado = adoOf(ctx);
      const res = await listingRead(
        deps.request(
          ado,
          `${repoPath(ado)}/pullrequests?searchCriteria.sourceRefName=${encodeURIComponent(
            `refs/heads/${branch}`,
          )}&searchCriteria.status=all&$top=10`,
        ),
      );
      return Promise.all(
        list<RawPr>(res).map(async (pr) => {
          const open = pr.status !== 'completed' && pr.status !== 'abandoned';
          const ci = open
            ? listedCi(await deps.checks(ado, pr.pullRequestId ?? 0, pr.repository?.project?.id))
            : null;
          return adoBranchPrFrom(pr, repoContext(ado), ci);
        }),
      );
    },

    async listOpen(ctx) {
      const ado = adoOf(ctx);
      const res = await listingRead(
        deps.request(ado, `${repoPath(ado)}/pullrequests?${adoPrListQuery()}`),
      );
      return mapAdoPrList(list(res), repoContext(ado));
    },

    /** A fork PR's head comes from the fork (see `fetchAdoForkHead`), a
     *  same-repo PR's from origin; on the branch `preparePrBranch` names. */
    async prepareBranch(ctx, pr) {
      const fork = adoForkHead(await deps.request(adoOf(ctx), prPath(ctx, pr.number)), ctx.remote);
      return preparePrBranch(
        { ...pr, fromFork: !!fork },
        {
          origin: (branch) => deps.fetchBranch(ctx.cwd, branch),
          fork: (branch) => deps.fetchForkHead(ctx.cwd, pr.number, fork!, branch),
        },
      );
    },

    failedChecks: (ctx, number) => listingRead(adoFailedChecks(ctx, number)),

    // ADO doesn't match a commit's author to a profile page.
    commitAuthorUrl: async () => null,

    /** The listing (or the PRs `filter.numbers` names), with the row facts
     *  ADO's list leaves out (see `rowFacts`) filled in for its newest PRs. */
    async list(ctx, filter) {
      const ado = adoOf(ctx);
      const [raw, me] = await Promise.all([
        filter?.numbers
          ? prsNumbered(ctx, filter.numbers)
          : listingRead(
              deps.request(ado, `${repoPath(ado)}/pullrequests?${adoPrListQuery(filter)}`),
            ).then((res) => list<RawPr>(res)),
        deps.getMyId(ado).catch((err: unknown) => {
          caught('adoReview.listMyId', err);
          return '';
        }),
      ]);
      const rows = mapAdoRelevantPrs(raw, repoContext(ado)).map((row, i) => ({
        ...row,
        viewer: adoViewerOn(raw[i], me),
        verdict: reviewVerdict(reviewersFrom(raw[i] ?? {})),
        headUrl: adoForkBranchUrl((raw[i] ?? {}) as Parameters<typeof adoForkBranchUrl>[0]),
      }));
      const newest = rows
        .map((row, i) => ({ row, raw: raw[i]! }))
        .sort((a, b) => b.row.number - a.row.number)
        .slice(0, ROW_FACTS_LIMIT);
      const facts = new Map<number, Partial<RelevantPr>>();
      for (let i = 0; i < newest.length; i += ROW_FACTS_CONCURRENCY) {
        const batch = newest.slice(i, i + ROW_FACTS_CONCURRENCY);
        const got = await Promise.all(batch.map((n) => rowFacts(ctx, n.raw, !!filter?.checks)));
        batch.forEach((n, j) => facts.set(n.row.number, got[j]!));
      }
      return rows.map((row) => ({ ...row, ...facts.get(row.number) }));
    },

    details: async (ctx, number) =>
      adoDetailsFrom(await fetchPr(ctx, number), repoContext(adoOf(ctx))),

    /** The details, with each thread's outdated flag from local git (see `adoReviewFrom`). */
    async load(ctx, number) {
      const ado = adoOf(ctx);
      const raw = await fetchPr(ctx, number);
      const { pr, iterations, threads } = raw;
      const { id, head, base } = latestIteration(iterations);
      const baseTip = (pr as RawPr | null)?.lastMergeTargetCommit?.commitId || null;
      // The PR's merge ref holds its head (a fork's too) and the target, should
      // Azure Repos refuse a fetch by sha.
      await deps.ensureCommits(ctx.cwd, [base, head, ...(baseTip ? [baseTip] : [])], undefined, [
        `refs/pull/${number}/merge`,
      ]);
      const [filesAtHead, changedSince] = await Promise.all([
        deps.filesAtCommit(ctx.cwd, head, threadPaths(threads)),
        changedThreads(ctx.cwd, adoThreadOrigins(threads, iterations, id), head),
      ]);
      return { ...adoReviewFrom({ ...raw, filesAtHead, changedSince }, repoContext(ado)), baseTip };
    },

    reply,

    // A general comment is a thread without a file: the reply goes in it.
    replyGeneral: async (ctx, number, to, body) =>
      reply(ctx, number, adoCommentRef(to.id).threadId, body),

    async react(ctx, number, commentId, content: PrReactionContent, on) {
      if (content !== 'LIKE') throw new ExpectedError('Azure DevOps has only likes');
      const req = adoLikeRequest(prPath(ctx, number), commentId, on);
      await deps.request(adoOf(ctx), req.path, { method: req.method });
    },

    async setResolved(ctx, number, threadId, resolved) {
      await deps.request(adoOf(ctx), `${prPath(ctx, number)}/threads/${threadId}`, {
        method: 'PATCH',
        body: { status: resolved ? 'fixed' : 'active' },
      });
    },

    async head(ctx, number) {
      const at = `${prPath(ctx, number)}/iterations`;
      const { head } = latestIteration(await deps.request(adoOf(ctx), at));
      if (!head) throw new ExpectedError(`PR #${number} has no head commit`);
      return head;
    },

    async replyThread(ctx, number, ref) {
      // A comment's id is numbered within its thread, so only the PR view's
      // "<thread>:<comment>" form of it (see adoReviewFrom) names a thread.
      const tid = ref.split(':')[0]!;
      const threads = await deps.request(adoOf(ctx), `${prPath(ctx, number)}/threads`);
      const found = list<RawThread>(threads).some((t) => isHumanThread(t) && String(t.id) === tid);
      return found ? tid : null;
    },

    /** ADO has no pending review: each comment posts on its own. The first
     *  failure stops the run, and the drafts that posted are reported so they
     *  aren't posted twice. */
    async submit(ctx, number, s) {
      if (
        s.comments.length === 0 &&
        s.replies.length === 0 &&
        !s.body.trim() &&
        adoVote(s.verdict) === null
      ) {
        return { postedDraftIds: [], error: { kind: 'other', message: 'Nothing to submit' } };
      }
      const ado = adoOf(ctx);
      const at = prPath(ctx, number);
      const posted: string[] = [];
      try {
        let tracking = new Map<string, number>();
        let iteration = 0;
        let head = '';
        if (s.comments.length > 0) {
          ({ id: iteration, head } = latestIteration(await deps.request(ado, `${at}/iterations`)));
          const pages: unknown[] = [];
          for (let skip = 0; ; ) {
            const page = (await deps.request(
              ado,
              `${at}/iterations/${iteration}/changes?$top=2000&$skip=${skip}`,
            )) as { nextSkip?: number };
            pages.push(page);
            if (!page?.nextSkip) break;
            skip = page.nextSkip;
          }
          tracking = changeTrackingIds(pages);
        }
        const lines = new Map<string, string[]>();
        const lineLength = async (path: string, line: number) => {
          if (!lines.has(path)) {
            const text = await deps.showFile(ctx.cwd, head, path).catch((err: unknown) => {
              caught('adoReview.showFile', err);
              return '';
            });
            lines.set(path, text.split('\n'));
          }
          return lines.get(path)![line - 1]?.length ?? 0;
        };
        for (const c of s.comments) {
          const anchored: AdoThreadAnchor = isOnLines(c)
            ? { ...c, lastLineLength: await lineLength(c.path, c.endLine) }
            : c;
          await deps.request(ado, `${at}/threads`, {
            method: 'POST',
            body: adoThreadBody(
              { path: c.path, body: c.body, ...anchored },
              { iteration, changeTrackingId: tracking.get(c.path) },
            ),
          });
          posted.push(c.draftId);
        }
        for (const r of s.replies) {
          const thread = await deps.request(ado, `${at}/threads/${r.threadId}`);
          await deps.request(ado, `${at}/threads/${r.threadId}/comments`, {
            method: 'POST',
            body: adoReplyBody(r.body, adoRootCommentId(thread)),
          });
          posted.push(r.draftId);
        }
        // The vote before the summary: a vote is safe to repeat and a summary
        // isn't, so whatever a retry repeats after a failure is harmless.
        const vote = adoVote(s.verdict);
        if (vote !== null) {
          const me = await deps.getMyId(ado);
          await deps.request(ado, `${at}/reviewers/${me}`, { method: 'PUT', body: { vote } });
        }
        if (s.body.trim()) {
          await deps.request(ado, `${at}/threads`, {
            method: 'POST',
            body: adoSummaryBody(s.body),
          });
        }
        return { postedDraftIds: posted };
      } catch (err) {
        caught('adoReview.submit', err);
        const error = adoWriteError(err);
        if (posted.length > 0 && error.kind === 'other') {
          error.message = `Comments posted; ${error.message}`;
        }
        return { postedDraftIds: posted, error };
      }
    },
  };
}

export const adoProvider: ForgeProvider = makeAdoProvider();
