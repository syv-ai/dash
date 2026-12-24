import { describe, it, expect, vi } from 'vitest';
import type { PrContext, PrSubmission } from '../types';
import prFixture from './fixtures/github-pr.json';
import relevantFixture from './fixtures/github-relevant-prs.json';
import {
  githubGeneralReplyRequest,
  githubReactionRequest,
  githubRelevantPrsFrom,
  githubReplyRequest,
  githubDetailsFrom,
  githubViewerReview,
  githubWriteError,
  makeGithubProvider,
  restCommentFrom,
  type GithubGit,
} from '../github';
import {
  getGithubFailedChecks,
  getGithubPullRequestHead,
  getGithubPullRequestsFrom,
  GithubCliMissingError,
  GithubSignedOutError,
  listGithubPullRequests,
  type GhCliStatus,
  type Gql,
  type Rest,
} from '@main/services/forge';
import { ensureCommits, type RunGit } from '@main/services/git';
import { errorResponse } from '@main/utils/errors';
import { loadPrReview } from '../loadReview';

// gh's PR reads that take no transport, faked: only the tests of a failing gh read them.
vi.mock('@main/services/forge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@main/services/forge')>()),
  getGithubFailedChecks: vi.fn(),
  getGithubPullRequestHead: vi.fn(),
  getGithubPullRequestsFrom: vi.fn(),
  listGithubPullRequests: vi.fn(),
}));

const comment = (
  id: string,
  login: string | null,
  body = 'b',
  createdAt = '2026-10-17T10:00:00Z',
) => ({
  id,
  author: login === null ? null : { login },
  viewerDidAuthor: login === 'me',
  body,
  createdAt,
  url: `u/${id}`,
});
const at = { number: 4, viewer: 'me' };

describe('githubDetailsFrom', () => {
  it('keeps every review thread, resolved or not, with its comments', () => {
    const pr = {
      reviewThreads: {
        nodes: [
          {
            id: 'T1',
            isResolved: false,
            isOutdated: false,
            path: 'src/a.ts',
            line: 12,
            startLine: 10,
            diffSide: 'RIGHT',
            comments: { nodes: [comment('C1', 'rev', 'Null here'), comment('C2', 'me', 'ok')] },
          },
          {
            id: 'T2',
            isResolved: true,
            isOutdated: false,
            path: 'src/b.ts',
            line: 3,
            diffSide: 'RIGHT',
            comments: { nodes: [comment('C3', 'rev')] },
          },
          {
            id: 'T3',
            isResolved: false,
            isOutdated: true,
            path: 'src/c.ts',
            line: null,
            startLine: null,
            diffSide: 'LEFT',
            comments: { nodes: [comment('C4', null)] },
          },
        ],
      },
    };
    const { threads } = githubDetailsFrom(pr, at);
    expect(
      threads.map((t) => [t.id, t.resolved, t.side, t.line, t.startLine, t.isOutdated]),
    ).toEqual([
      ['T1', false, 'RIGHT', 12, 10, false],
      ['T2', true, 'RIGHT', 3, null, false],
      ['T3', false, 'LEFT', null, null, true],
    ]);
    expect(threads[0]!.comments[0]).toEqual({
      id: 'C1',
      author: 'rev',
      authorUrl: null,
      body: 'Null here',
      createdAt: '2026-10-17T10:00:00Z',
      url: 'u/C1',
      reactions: [],
      byViewer: false,
      byBot: false,
    });
    expect(threads[0]!.comments[1]!.byViewer).toBe(true);
    // A deleted account reads as GitHub's "ghost".
    expect(threads[2]!.comments[0]!.author).toBe('ghost');
  });

  it("marks an app's comments: GraphQL's Bot type, or a [bot] login", () => {
    const pr = {
      comments: {
        nodes: [
          { ...comment('C1', 'rev'), author: { __typename: 'User', login: 'rev' } },
          { ...comment('C2', 'copilot'), author: { __typename: 'Bot', login: 'copilot' } },
          comment('C3', 'renovate[bot]'),
        ],
      },
    };
    expect(githubDetailsFrom(pr, at).conversation.map((c) => c.byBot)).toEqual([false, true, true]);
    expect(restCommentFrom({ node_id: 'X', user: { login: 'ci', type: 'Bot' } }).byBot).toBe(true);
  });

  it('merges general comments and review summaries into the conversation, oldest first', () => {
    const pr = {
      comments: {
        nodes: [
          comment('IC2', 'ann', 'later', '2026-10-17T12:00:00Z'),
          comment('IC1', 'bo', 'first', '2026-10-17T09:00:00Z'),
        ],
      },
      reviews: {
        nodes: [
          {
            ...comment('R1', 'cy', 'Looks good overall', '2026-10-17T11:00:00Z'),
            state: 'APPROVED',
          },
          { ...comment('R2', 'cy', '', '2026-10-17T11:30:00Z'), state: 'COMMENTED' },
          { ...comment('R3', 'me', 'draft summary', '2026-10-17T11:45:00Z'), state: 'PENDING' },
        ],
      },
    };
    expect(githubDetailsFrom(pr, at).conversation.map((c) => c.id)).toEqual(['IC1', 'R1', 'IC2']);
  });

  it('keeps what a reply to a conversation item quotes: its id, author and text', () => {
    const pr = { comments: { nodes: [comment('IC_1', 'bo', 'Split this?')] } };
    expect(githubDetailsFrom(pr, at).conversation[0]).toMatchObject({
      id: 'IC_1',
      author: 'bo',
      body: 'Split this?',
    });
  });

  it('describes the PR and offers only "comment" on your own PR', () => {
    const base = { title: 'Fix it', body: 'Because', url: 'https://x/pull/4', headRefOid: 'H' };
    const theirs = githubDetailsFrom({ ...base, viewerDidAuthor: false }, at);
    expect(theirs).toMatchObject({
      provider: 'github',
      number: 4,
      title: 'Fix it',
      body: 'Because',
      url: 'https://x/pull/4',
      head: 'H',
      viewerIsAuthor: false,
      verdicts: ['comment', 'approve', 'request_changes'],
    });
    expect(theirs.partial).toBeUndefined();
    expect(githubDetailsFrom({ ...base, viewerDidAuthor: true }, at).verdicts).toEqual(['comment']);
  });

  it('describes who wrote it, where it stands, its branches, people and checks', () => {
    const review = githubDetailsFrom(prFixture, at);
    expect(review).toMatchObject({
      author: 'bo',
      authorUrl: 'https://github.com/bo',
      createdAt: '2026-11-01T09:00:00Z',
      lastActivityAt: '2026-11-20T15:30:00Z',
      state: 'open',
      baseRef: 'main',
      headRef: 'fix/it',
      assignees: ['bo', 'ann'],
      issues: [{ number: 12, title: 'It breaks', url: 'https://github.com/o/r/issues/12' }],
    });
    // A re-request outranks the review before it; a dismissed review doesn't
    // count; a comment after an approval leaves it approved; a team is a group.
    expect(review.reviewers).toEqual([
      { name: 'ann', url: 'https://github.com/ann', state: 'approved' },
      { name: 'cy', url: 'https://github.com/cy', state: 'pending' },
      { name: 'di', url: null, state: 'commented' },
      { name: 'fay', url: null, state: 'approved' },
      {
        name: 'core-team',
        url: 'https://github.com/orgs/o/teams/core-team',
        state: 'pending',
        group: true,
      },
    ]);
    expect(review.checks).toEqual([
      { name: 'test', state: 'passing', url: 'https://github.com/o/r/actions/runs/1' },
      { name: 'lint', state: 'failing', url: 'https://github.com/o/r/actions/runs/2' },
      { name: 'deploy', state: 'skipped', url: null },
      { name: 'ci/circleci', state: 'pending', url: 'https://circleci.com/x' },
    ]);
    const state = (over: object) => githubDetailsFrom({ ...prFixture, ...over }, at).state;
    expect(state({ isDraft: true })).toBe('draft');
    expect(state({ state: 'MERGED' })).toBe('merged');
    expect(state({ state: 'CLOSED', isDraft: true })).toBe('closed');
  });

  it("says whether you're a requested reviewer, by your login", () => {
    const pr = {
      reviewRequests: {
        nodes: [{ requestedReviewer: { login: 'other' } }, { requestedReviewer: {} }],
      },
    };
    expect(githubDetailsFrom(pr, at).viewerIsRequestedReviewer).toBe(false);
    pr.reviewRequests.nodes.push({ requestedReviewer: { login: 'me' } });
    expect(githubDetailsFrom(pr, at).viewerIsRequestedReviewer).toBe(true);
    expect(githubDetailsFrom(pr, { ...at, viewer: '' }).viewerIsRequestedReviewer).toBe(false);
  });

  it("says whether you're assigned and whether you've commented, by your login", () => {
    const comment = (who: string) => ({ author: { login: who } });
    const pr = {
      assignees: { nodes: [{ login: 'other' }] },
      comments: { nodes: [comment('other')] },
      reviews: { nodes: [{ ...comment('me'), state: 'PENDING' }] },
      reviewThreads: { nodes: [{ comments: { nodes: [comment('other')] } }] },
    };
    expect(githubDetailsFrom(pr, at)).toMatchObject({
      viewerIsAssignee: false,
      viewerCommented: false,
    });
    pr.assignees.nodes.push({ login: 'me' });
    pr.reviewThreads.nodes[0]!.comments.nodes.push(comment('me'));
    expect(githubDetailsFrom(pr, at)).toMatchObject({
      viewerIsAssignee: true,
      viewerCommented: true,
    });
    expect(githubDetailsFrom(pr, { ...at, viewer: '' })).toMatchObject({
      viewerIsAssignee: false,
      viewerCommented: false,
    });
  });

  it("links each comment's author and keeps the reactions someone gave", () => {
    const review = githubDetailsFrom(prFixture, at);
    const [first, second] = review.threads[0]!.comments;
    expect(first).toMatchObject({
      author: 'ann',
      authorUrl: 'https://github.com/ann',
      reactions: [
        { content: 'THUMBS_UP', count: 2, viewerReacted: true },
        { content: 'EYES', count: 1, viewerReacted: false },
      ],
    });
    // A deleted account has no page; no one reacted to it.
    expect(second).toMatchObject({ author: 'ghost', authorUrl: null, reactions: [] });
    expect(review.conversation[0]!.reactions).toEqual([
      { content: 'HOORAY', count: 3, viewerReacted: false },
    ]);
  });

  it('flags a review with more threads than were loaded', () => {
    const pr = { reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] } };
    expect(githubDetailsFrom(pr, at).partial).toBe(true);
  });

  it('tolerates junk', () => {
    expect(githubDetailsFrom(null, at)).toMatchObject({
      threads: [],
      conversation: [],
      title: '',
      author: 'ghost',
      state: 'open',
      reviewers: [],
      assignees: [],
      checks: [],
    });
    expect(
      githubDetailsFrom({ reviewThreads: { nodes: [null, { isResolved: false }] } }, at).threads,
    ).toEqual([
      {
        id: '',
        path: '',
        line: null,
        startLine: null,
        side: 'RIGHT',
        isOutdated: false,
        resolved: false,
        comments: [],
      },
    ]);
  });
});

type Call = { query: string; vars: Record<string, string | number | boolean> };

/** A fake `gh api graphql` that records calls and answers by mutation name. */
function fakeGql(answers: { pending?: boolean; failOn?: string; noRoot?: boolean } = {}) {
  const calls: Call[] = [];
  const gql: Gql = async (_cwd, query, vars) => {
    calls.push({ query, vars });
    const op =
      /(addPullRequestReviewThreadReply|addPullRequestReviewThread|addPullRequestReview|submitPullRequestReview|deletePullRequestReview|unresolveReviewThread|resolveReviewThread|pullRequest\(number|node\(id)/.exec(
        query,
      )?.[1];
    if (answers.failOn && op === answers.failOn) throw new Error('GraphQL: something broke');
    if (op === 'pullRequest(number')
      return {
        repository: {
          pullRequest: { id: 'PR_1', reviews: { nodes: answers.pending ? [{ id: 'R_old' }] : [] } },
        },
      };
    if (op === 'node(id')
      return { node: { comments: { nodes: answers.noRoot ? [] : [{ databaseId: 1234 }] } } };
    if (op === 'addPullRequestReview')
      return { addPullRequestReview: { pullRequestReview: { id: 'R_1' } } };
    return {};
  };
  const ops = () => calls.map((c) => /(?:mutation|query)[^{]*\{\s*(\w+)/.exec(c.query)?.[1] ?? '?');
  return { gql, calls, ops };
}

const ctx = { cwd: '/repo', projectId: 'p1', remote: null };
const submission: PrSubmission = {
  verdict: 'request_changes',
  body: 'Two things',
  comments: [
    { draftId: 'd1', path: 'src/a.ts', startLine: 3, endLine: 3, body: 'one line' },
    { draftId: 'd2', path: 'src/b.ts', startLine: 10, endLine: 12, body: 'a range' },
  ],
  replies: [{ draftId: 'd3', threadId: 'T_9', body: 'agreed' }],
};

describe('githubViewerReview', () => {
  const review = (
    login: string,
    state: string,
    oid = 'H1',
    submittedAt = '2026-11-01T00:00:00Z',
  ) => ({
    author: { login },
    state,
    submittedAt,
    commit: { oid },
  });
  const pr = (reviews: unknown[], headRefOid = 'H1') => ({
    headRefOid,
    reviews: { nodes: reviews },
  });

  it('is null when the viewer has no submitted review', () => {
    expect(githubViewerReview(pr([review('ann', 'APPROVED')]), 'me')).toBeNull();
    expect(
      githubViewerReview(pr([review('me', 'PENDING'), review('me', 'DISMISSED')]), 'me'),
    ).toBeNull();
    expect(githubViewerReview(pr([review('me', 'APPROVED')]), '')).toBeNull();
  });

  it('keeps an approval through a later plain comment, dated by the latest review', () => {
    const r = githubViewerReview(
      pr([
        review('me', 'APPROVED', 'H1', '2026-11-01T00:00:00Z'),
        review('me', 'COMMENTED', 'H1', '2026-11-02T00:00:00Z'),
      ]),
      'me',
    );
    expect(r).toEqual({ state: 'approved', at: '2026-11-02T00:00:00Z', stale: false });
  });

  it('is stale once the head moved past the commit it reviewed', () => {
    expect(githubViewerReview(pr([review('me', 'COMMENTED', 'H0')], 'H1'), 'me')?.stale).toBe(true);
  });
});

describe('githubProvider.submit', () => {
  it('puts comments and replies in one pending review, then submits it with the verdict', async () => {
    const { gql, calls, ops } = fakeGql();
    const result = await makeGithubProvider(gql).submit(ctx, 4, submission);
    expect(result).toEqual({ postedDraftIds: ['d1', 'd2', 'd3'] });
    expect(ops()).toEqual([
      'repository',
      'addPullRequestReview',
      'addPullRequestReviewThread',
      'addPullRequestReviewThread',
      'addPullRequestReviewThreadReply',
      'submitPullRequestReview',
    ]);
    expect(calls[0]!.vars).toEqual({ owner: '{owner}', name: '{repo}', number: 4 });
    expect(calls[2]!.vars).toEqual({ review: 'R_1', path: 'src/a.ts', line: 3, body: 'one line' });
    expect(calls[2]!.query).not.toContain('startLine');
    expect(calls[3]!.vars).toEqual({
      review: 'R_1',
      path: 'src/b.ts',
      line: 12,
      body: 'a range',
      startLine: 10,
    });
    expect(calls[3]!.query).toContain('startSide: RIGHT');
    expect(calls[4]!.vars).toEqual({ review: 'R_1', thread: 'T_9', body: 'agreed' });
    expect(calls[5]!.vars).toEqual({ review: 'R_1', event: 'REQUEST_CHANGES', body: 'Two things' });
  });

  it('deletes the pending review and posts nothing when a step fails, naming the draft', async () => {
    const { gql, ops } = fakeGql({ failOn: 'addPullRequestReviewThreadReply' });
    const result = await makeGithubProvider(gql).submit(ctx, 4, submission);
    expect(result).toEqual({
      postedDraftIds: [],
      error: { kind: 'other', message: 'reply to thread T_9 ("agreed"): GraphQL: something broke' },
    });
    expect(ops().at(-1)).toBe('deletePullRequestReview');
  });

  it('names the line a failed comment was on', async () => {
    const { gql } = fakeGql({ failOn: 'addPullRequestReviewThread' });
    const result = await makeGithubProvider(gql).submit(ctx, 4, submission);
    expect(result.error).toEqual({
      kind: 'other',
      message: 'comment on src/a.ts:3 ("one line"): GraphQL: something broke',
    });
  });

  describe('a comment on a whole file', () => {
    const onFile: PrSubmission = {
      ...submission,
      comments: [
        { draftId: 'f1', path: 'src/c.ts', startLine: null, endLine: null, body: 'whole file' },
        ...submission.comments,
      ],
    };

    it('posts as a FILE thread in the same pending review as the line comments', async () => {
      const { gql, calls, ops } = fakeGql();
      const result = await makeGithubProvider(gql).submit(ctx, 4, onFile);
      expect(result).toEqual({ postedDraftIds: ['f1', 'd1', 'd2', 'd3'] });
      expect(ops().slice(1, 4)).toEqual([
        'addPullRequestReview',
        'addPullRequestReviewThread',
        'addPullRequestReviewThread',
      ]);
      expect(calls[2]!.vars).toEqual({ review: 'R_1', path: 'src/c.ts', body: 'whole file' });
      expect(calls[2]!.query).toContain('subjectType: FILE');
      expect(calls[2]!.query).not.toContain('line');
    });

    it('names its file when it fails, and posts nothing of the review', async () => {
      const { gql, ops } = fakeGql({ failOn: 'addPullRequestReviewThread' });
      const result = await makeGithubProvider(gql).submit(ctx, 4, onFile);
      expect(result).toEqual({
        postedDraftIds: [],
        error: {
          kind: 'other',
          message: 'comment on src/c.ts ("whole file"): GraphQL: something broke',
        },
      });
      expect(ops().at(-1)).toBe('deletePullRequestReview');
    });
  });

  it('refuses to write when the viewer already has a pending review on GitHub', async () => {
    const { gql, ops } = fakeGql({ pending: true });
    expect(await makeGithubProvider(gql).submit(ctx, 4, submission)).toEqual({
      postedDraftIds: [],
      error: { kind: 'pending-review' },
    });
    expect(ops()).toEqual(['repository']);
  });

  it('refuses an empty comment-only submission without calling GitHub', async () => {
    const { gql, calls } = fakeGql();
    const empty: PrSubmission = { verdict: 'comment', body: ' ', comments: [], replies: [] };
    expect((await makeGithubProvider(gql).submit(ctx, 4, empty)).error).toEqual({
      kind: 'other',
      message: 'Nothing to submit',
    });
    expect(calls).toEqual([]);
  });

  it('approves with no comments', async () => {
    const { gql, calls } = fakeGql();
    const approve: PrSubmission = { verdict: 'approve', body: '', comments: [], replies: [] };
    expect(await makeGithubProvider(gql).submit(ctx, 4, approve)).toEqual({ postedDraftIds: [] });
    expect(calls.at(-1)!.vars).toMatchObject({ event: 'APPROVE' });
  });
});

describe('githubRelevantPrsFrom', () => {
  it('maps each listed PR with its counts, threads and rolled-up checks', () => {
    const [own, draft] = githubRelevantPrsFrom(relevantFixture);
    expect(own).toEqual({
      number: 215,
      title: 'Review mode tabs',
      url: 'https://github.com/o/r/pull/215',
      state: 'open',
      draft: false,
      author: 'alice',
      headRefName: 'feat/tabs',
      baseRefName: 'main',
      provider: 'github',
      fromFork: false,
      updatedAt: '2026-11-24T09:00:00Z',
      additions: 120,
      deletions: 14,
      threads: { open: 2, total: 3 },
      ci: 'failing',
      viewer: { isAuthor: false, isAssignee: true, isRequestedReviewer: true },
      issues: [
        { number: 12, title: 'Tabs for review mode', url: 'https://github.com/o/r/issues/12' },
      ],
      // Asked of you (and others), no review in yet.
      verdict: 'pending',
      headUrl: null,
      commits: 4,
      headSha: 'a1b2c3',
    });
    expect(draft).toMatchObject({
      state: 'open',
      draft: true,
      author: '',
      fromFork: true,
      threads: { open: 0, total: 0 },
      ci: null,
      // A team's request isn't you.
      viewer: { isAuthor: true, isAssignee: false, isRequestedReviewer: false },
      issues: [],
    });
  });

  it("can't say where you stand when the answer doesn't name you", () => {
    const anonymous = githubRelevantPrsFrom({ ...relevantFixture, viewer: null });
    expect(anonymous.map((p) => p.viewer)).toEqual([null, null]);
  });

  it('is empty for an answer without the repository', () => {
    expect(githubRelevantPrsFrom({})).toEqual([]);
  });
});

describe('githubProvider.details and load', () => {
  const answer = { viewer: { login: 'me' }, repository: { pullRequest: prFixture } };
  const gql: Gql = async () => answer;
  const fakeGit = () => {
    const git: string[] = [];
    const deps: GithubGit = {
      ensureCommits: async (_cwd, shas, _run, refs) =>
        void git.push(`fetch ${[...shas, ...(refs ?? [])].join(' ')}`),
      mergeBase: async (_cwd, a, b) => {
        git.push(`merge-base ${a} ${b}`);
        return 'MB';
      },
    };
    return { git, deps };
  };

  it('tells the PR as GitHub does, without a git call', async () => {
    const { git, deps } = fakeGit();
    const details = await makeGithubProvider(gql, undefined, deps).details(ctx, 4);
    expect(details).toEqual(githubDetailsFrom(prFixture, at));
    expect(details).not.toHaveProperty('base');
    expect(git).toEqual([]);
  });

  it('loads the details with the base tip and head fetched, diffed from their merge-base', async () => {
    const { git, deps } = fakeGit();
    const forge = makeGithubProvider(gql, undefined, deps);
    const review = await forge.load(ctx, 4);
    expect(git).toEqual(['fetch B0 H refs/pull/4/head', 'merge-base B0 H']);
    expect(review).toEqual({ ...(await forge.details(ctx, 4)), base: 'MB', baseTip: 'B0' });
  });

  it("answers a failed load with git's reason and Dash's link for the fix", async () => {
    const expired: RunGit = async (_cwd, args) => {
      if (args[0] !== 'fetch') throw new Error('missing');
      throw Object.assign(new Error('Command failed'), {
        stderr:
          'remote: Authentication failed: your SSH key has expired. To restore access, visit https://aka.ms/ado-ssh-public-key-expired',
      });
    };
    const forge = makeGithubProvider(gql, undefined, {
      ensureCommits: (cwd, shas, _run, refs) => ensureCommits(cwd, shas, expired, refs),
      mergeBase: async () => 'MB',
    });
    const err = await loadPrReview(forge, ctx, 4).catch((e: unknown) => e);
    expect(errorResponse(err)).toEqual({
      success: false,
      code: 'REMOTE',
      error: expect.stringMatching(/^Could not fetch B0 from origin: Your Azure DevOps SSH key/),
      link: 'https://aka.ms/ado-ssh-public-key-expired',
    });
  });

  it('rejects a PR GitHub does not have', async () => {
    const forge = makeGithubProvider(async () => ({ repository: { pullRequest: null } }));
    await expect(forge.details(ctx, 9)).rejects.toThrow('PR #9 not found');
  });
});

describe('githubProvider.list', () => {
  it('asks for one side of the branch, leaving the other unset', async () => {
    const calls: Record<string, unknown>[] = [];
    const gql: Gql = async (_cwd, _query, vars) => {
      calls.push(vars);
      return relevantFixture;
    };
    const prs = await makeGithubProvider(gql).list(ctx, { base: 'feat/tabs' });
    expect(prs.map((p) => p.number)).toEqual([215, 210]);
    expect(calls).toEqual([{ owner: '{owner}', name: '{repo}', base: 'feat/tabs' }]);
  });

  describe('by number', () => {
    const [open, other] = relevantFixture.repository.pullRequests.nodes;
    /** gh's printed answer for PRs 215 and 99, which the repository hasn't got. */
    const partial = (type = 'NOT_FOUND') =>
      JSON.stringify({
        data: { viewer: { login: 'me' }, repository: { pr215: open, pr99: null } },
        errors: [{ type, path: ['repository', 'pr99'], message: 'Could not resolve' }],
      });

    it('reads them in one call of the listing fields, in any state', async () => {
      const queries: string[] = [];
      const gql: Gql = async (_cwd, query) => {
        queries.push(query);
        return {
          viewer: { login: 'me' },
          repository: { pr215: open, pr210: { ...other, state: 'MERGED' } },
        };
      };
      const prs = await makeGithubProvider(gql).list(ctx, { numbers: [215, 210] });
      expect(prs.map((p) => [p.number, p.state])).toEqual([
        [215, 'open'],
        [210, 'merged'],
      ]);
      expect(queries).toHaveLength(1);
      expect(queries[0]).toContain('pr215: pullRequest(number: 215) { ...RelevantPrFields }');
      expect(queries[0]).toContain('pr210: pullRequest(number: 210) { ...RelevantPrFields }');
    });

    it("leaves out a number the repository hasn't got, though gh fails the call", async () => {
      const failed = Object.assign(new Error('gh: Could not resolve'), { stdout: partial() });
      const prs = await makeGithubProvider(() => Promise.reject(failed)).list(ctx, {
        numbers: [215, 99],
      });
      expect(prs.map((p) => p.number)).toEqual([215]);
    });

    it('fails on any other error, and asks nothing for no numbers', async () => {
      const failed = Object.assign(new Error('gh: forbidden'), { stdout: partial('FORBIDDEN') });
      const gql = vi.fn<Gql>(() => Promise.reject(failed));
      const forge = makeGithubProvider(gql, undefined, undefined, async () => 'signed-in');
      await expect(forge.list(ctx, { numbers: [215, 99] })).rejects.toBe(failed);
      gql.mockClear();
      expect(await forge.list(ctx, { numbers: [] })).toEqual([]);
      expect(gql).not.toHaveBeenCalled();
    });
  });
});

describe('the GitHub listings, when gh fails', () => {
  /** Every listing read of a provider whose reads all fail (with `failure`),
   *  gh's login check answering `status`. */
  function failingListings(status: GhCliStatus, failure: Error = new Error('gh: HTTP 401')) {
    vi.mocked(getGithubPullRequestsFrom).mockRejectedValue(failure);
    vi.mocked(listGithubPullRequests).mockRejectedValue(failure);
    const gql: Gql = () => Promise.reject(failure);
    const cliStatus = vi.fn((_host: string | null) => Promise.resolve(status));
    const forge = makeGithubProvider(gql, undefined, undefined, cliStatus);
    return {
      failure,
      cliStatus,
      reads: (at: PrContext = ctx) => [
        forge.prsFrom(at, 'feat/x'),
        forge.list(at),
        forge.listOpen(at),
      ],
    };
  }

  it('says gh has no login, or is not installed, on every listing, by its login check', async () => {
    for (const read of failingListings('signed-out').reads()) {
      await expect(read).rejects.toThrow(GithubSignedOutError);
    }
    for (const read of failingListings('missing').reads()) {
      await expect(read).rejects.toThrow(GithubCliMissingError);
    }
  });

  it("leaves the read's own error when gh is signed in or its check didn't finish", async () => {
    for (const status of ['signed-in', 'unknown'] as const) {
      const { failure, reads } = failingListings(status);
      for (const read of reads()) await expect(read).rejects.toBe(failure);
    }
  });

  it("answers gh's own refusal (offline) as REMOTE with gh's first line, not as an exception", async () => {
    const offline = Object.assign(new Error('Command failed: gh pr list'), {
      code: 1,
      stderr: 'error connecting to api.github.com\ncheck your internet connection\n',
    });
    for (const read of failingListings('signed-in', offline).reads()) {
      await expect(read).rejects.toMatchObject({
        name: 'IpcError',
        code: 'REMOTE',
        message: 'error connecting to api.github.com',
      });
    }
  });

  it('answers gh killed at its timeout as REMOTE, not as an exception', async () => {
    const slow = Object.assign(new Error('Command failed: gh pr list'), {
      killed: true,
      code: null,
      signal: 'SIGTERM',
    });
    for (const read of failingListings('signed-in', slow).reads()) {
      await expect(read).rejects.toMatchObject({
        code: 'REMOTE',
        message: expect.stringMatching(/didn't respond in time/),
      });
    }
  });

  it("says why a PR, its head or its threads didn't read in gh's own first line, not the query it ran", async () => {
    const refused = Object.assign(
      new Error(
        'gh: Could not resolve to a PullRequest\nCommand failed: gh api graphql -f query=query {\n}',
      ),
      { code: 1, stderr: 'gh: Could not resolve to a PullRequest\n' },
    );
    const forge = makeGithubProvider(
      () => Promise.reject(refused),
      undefined,
      undefined,
      () => Promise.resolve('signed-in'),
    );
    const reads = [
      forge.details(ctx, 4),
      forge.load(ctx, 4),
      forge.head(ctx, 4),
      forge.replyThread(ctx, 4, 'PRRT_1'),
    ];
    for (const read of await Promise.allSettled(reads)) {
      expect(read).toMatchObject({
        status: 'rejected',
        reason: { code: 'REMOTE', message: 'gh: Could not resolve to a PullRequest' },
      });
    }
  });

  it("says why a PR's branch or its failed checks didn't read in gh's own first line, or that gh has no login", async () => {
    const refused = Object.assign(
      new Error('Command failed: gh pr view 4 --json headRefName\nHTTP 502\nTry again'),
      { code: 1, stderr: 'HTTP 502\nTry again\n' },
    );
    vi.mocked(getGithubPullRequestHead).mockRejectedValue(refused);
    vi.mocked(getGithubFailedChecks).mockRejectedValue(refused);
    const reads = (status: GhCliStatus) => {
      const forge = makeGithubProvider(undefined, undefined, undefined, async () => status);
      return [
        forge.prepareBranch(ctx, { number: 4, headRefName: 'f/x' }),
        forge.failedChecks(ctx, 4),
      ];
    };
    for (const read of await Promise.allSettled(reads('signed-in'))) {
      expect(read).toMatchObject({
        status: 'rejected',
        reason: { code: 'REMOTE', message: 'HTTP 502' },
      });
    }
    for (const read of await Promise.allSettled(reads('signed-out'))) {
      expect(read).toMatchObject({ reason: { code: 'GH_SIGNED_OUT' } });
    }
  });

  it("says why a reply, a resolve or a reaction failed in gh's own first line, not the query it ran", async () => {
    const refused = Object.assign(
      new Error('gh: Resource not accessible\nCommand failed: gh api graphql -f query=query {\n}'),
      { code: 1, stderr: 'gh: Resource not accessible\n' },
    );
    const fails = () => Promise.reject(refused);
    const signedIn = async () => 'signed-in' as const;
    const forge = makeGithubProvider(fails, fails, undefined, signedIn);
    const posting = makeGithubProvider(fakeGql().gql, fails, undefined, signedIn);
    const calls = [
      forge.reply(ctx, 4, 'PRRT_1', 'x'),
      posting.reply(ctx, 4, 'PRRT_1', 'x'),
      forge.replyGeneral(ctx, 4, { id: 'IC_1', author: 'ada', body: 'Why?' }, 'x'),
      forge.setResolved(ctx, 4, 'PRRT_1', true),
      forge.react(ctx, 4, 'PRRC_1', 'ROCKET', true),
    ];
    for (const call of await Promise.allSettled(calls)) {
      expect(call).toMatchObject({
        status: 'rejected',
        reason: { code: 'REMOTE', message: 'gh: Resource not accessible' },
      });
    }
  });

  it('says a reply whose post timed out may be on the PR, and nothing of the kind of its lookup', async () => {
    const slow = Object.assign(new Error('Command failed: gh api'), { killed: true, code: null });
    const fails = () => Promise.reject(slow);
    const signedIn = async () => 'signed-in' as const;
    const posting = makeGithubProvider(fakeGql().gql, fails, undefined, signedIn);
    const mayBePosted = {
      code: 'REMOTE',
      message: expect.stringMatching(/may have been posted.*Check the PR/),
    };
    await expect(posting.reply(ctx, 4, 'PRRT_1', 'x')).rejects.toMatchObject(mayBePosted);
    await expect(
      posting.replyGeneral(ctx, 4, { id: 'IC_1', author: 'ada', body: 'Why?' }, 'x'),
    ).rejects.toMatchObject(mayBePosted);
    const looking = makeGithubProvider(fails, fails, undefined, signedIn);
    await expect(looking.reply(ctx, 4, 'PRRT_1', 'x')).rejects.toThrow(/Try again in a moment/);
  });

  it("asks about the remote's host, or gh's default one for an SSH host that may be an alias", async () => {
    const { cliStatus, reads } = failingListings('signed-out');
    const at = (remote: string) => ({ ...ctx, remote });
    await Promise.allSettled(reads(at('https://ghe.corp.example/o/r.git')));
    expect(cliStatus.mock.calls.map(([host]) => host)).toEqual(Array(3).fill('ghe.corp.example'));
    cliStatus.mockClear();
    await Promise.allSettled(reads(at('git@github-work:o/r.git')));
    expect(cliStatus.mock.calls.map(([host]) => host)).toEqual([null, null, null]);
  });

  it('asks gh only once a listing has failed', async () => {
    const cliStatus = vi.fn((_host: string | null) => Promise.resolve<GhCliStatus>('signed-out'));
    const gql: Gql = async () => relevantFixture;
    await makeGithubProvider(gql, undefined, undefined, cliStatus).list(ctx);
    expect(cliStatus).not.toHaveBeenCalled();
  });
});

describe('githubProvider.setResolved', () => {
  it('resolves or unresolves the thread', async () => {
    const { gql, ops, calls } = fakeGql();
    const gh = makeGithubProvider(gql);
    await gh.setResolved(ctx, 4, 'T_1', true);
    await gh.setResolved(ctx, 4, 'T_1', false);
    expect(ops()).toEqual(['resolveReviewThread', 'unresolveReviewThread']);
    expect(calls[0]!.vars).toEqual({ id: 'T_1' });
  });
});

describe('githubProvider.react', () => {
  it('adds or removes the reaction on the comment node', () => {
    const add = githubReactionRequest('PRRC_1', 'HEART', true);
    expect(add.query).toContain('addReaction(input: { subjectId: $subject, content: $content })');
    expect(add.vars).toEqual({ subject: 'PRRC_1', content: 'HEART' });
    expect(githubReactionRequest('PRRC_1', 'HEART', false).query).toContain('removeReaction(');
  });

  it("sends the mutation, and refuses ADO's like", async () => {
    const { gql, ops, calls } = fakeGql();
    const gh = makeGithubProvider(gql);
    await gh.react(ctx, 4, 'PRRC_1', 'ROCKET', true);
    await gh.react(ctx, 4, 'PRRC_1', 'ROCKET', false);
    expect(ops()).toEqual(['addReaction', 'removeReaction']);
    expect(calls[0]!.vars).toEqual({ subject: 'PRRC_1', content: 'ROCKET' });
    await expect(gh.react(ctx, 4, 'PRRC_1', 'LIKE', true)).rejects.toThrow('no "like"');
  });
});

describe('githubProvider.reply', () => {
  it("posts at once through REST, under the thread's first comment", () => {
    expect(githubReplyRequest(4, 1234, 'agreed')).toEqual({
      method: 'POST',
      path: 'repos/{owner}/{repo}/pulls/4/comments/1234/replies',
      fields: { body: 'agreed' },
    });
  });

  it('looks up the first comment, posts, and answers the comment', async () => {
    const { gql, calls } = fakeGql();
    const posts: Parameters<Rest>[] = [];
    const rest: Rest = async (...args) => {
      posts.push(args);
      return {
        id: 99,
        node_id: 'PRRC_9',
        user: { login: 'me' },
        body: 'agreed',
        created_at: '2026-11-24T10:00:00Z',
        html_url: 'https://github.com/o/r/pull/4#discussion_r99',
      };
    };
    const comment = await makeGithubProvider(gql, rest).reply(ctx, 4, 'PRRT_1', 'agreed');
    expect(calls[0]!.vars).toEqual({ thread: 'PRRT_1' });
    expect(posts).toEqual([
      ['/repo', 'POST', 'repos/{owner}/{repo}/pulls/4/comments/1234/replies', { body: 'agreed' }],
    ]);
    expect(comment).toEqual({
      id: 'PRRC_9',
      author: 'me',
      authorUrl: null,
      reactions: [],
      body: 'agreed',
      createdAt: '2026-11-24T10:00:00Z',
      url: 'https://github.com/o/r/pull/4#discussion_r99',
      byViewer: true,
      byBot: false,
    });
  });

  it('refuses a thread without a comment, posting nothing', async () => {
    const { gql } = fakeGql({ noRoot: true });
    const rest: Rest = async () => {
      throw new Error('should not post');
    };
    await expect(makeGithubProvider(gql, rest).reply(ctx, 4, 'PRRT_1', 'x')).rejects.toThrow(
      'no comment',
    );
  });

  it('reads a deleted account as ghost', () => {
    expect(restCommentFrom({ node_id: 'X', user: null }).author).toBe('ghost');
  });
});

describe('githubProvider.replyGeneral', () => {
  const to = { id: 'IC_kwDO1', author: 'ada', body: 'Can we split this?\nIt is big.' };
  const quoted = '> Can we split this?\n> It is big.\n\n@ada Yes, will do.';

  it('posts a PR (issue) comment quoting the original and mentioning its author', () => {
    expect(githubGeneralReplyRequest(4, to, 'Yes, will do.')).toEqual({
      method: 'POST',
      path: 'repos/{owner}/{repo}/issues/4/comments',
      fields: { body: quoted },
    });
  });

  it('posts once, without GraphQL, and answers the comment', async () => {
    const { gql, calls } = fakeGql();
    const posts: Parameters<Rest>[] = [];
    const rest: Rest = async (...args) => {
      posts.push(args);
      return {
        id: 7,
        node_id: 'IC_kwDO7',
        user: { login: 'me', html_url: 'https://github.com/me' },
        body: quoted,
        created_at: '2026-11-25T10:00:00Z',
        html_url: 'https://github.com/o/r/pull/4#issuecomment-7',
      };
    };
    const comment = await makeGithubProvider(gql, rest).replyGeneral(ctx, 4, to, 'Yes, will do.');
    expect(calls).toEqual([]);
    expect(posts).toEqual([
      ['/repo', 'POST', 'repos/{owner}/{repo}/issues/4/comments', { body: quoted }],
    ]);
    expect(comment).toEqual({
      id: 'IC_kwDO7',
      author: 'me',
      authorUrl: 'https://github.com/me',
      reactions: [],
      body: quoted,
      createdAt: '2026-11-25T10:00:00Z',
      url: 'https://github.com/o/r/pull/4#issuecomment-7',
      byViewer: true,
      byBot: false,
    });
  });
});

describe('githubProvider.replyThread', () => {
  const threads: Gql = async () => ({
    repository: {
      pullRequest: {
        reviewThreads: {
          nodes: [
            { id: 'PRRT_1', comments: { nodes: [{ id: 'PRRC_1', databaseId: 4504285548 }] } },
            { id: 'PRRT_2', comments: { nodes: [{ id: 'PRRC_2', databaseId: 4504285549 }] } },
          ],
        },
      },
    },
  });

  it("finds the thread by its id, or a comment's node or REST id", async () => {
    const gh = makeGithubProvider(threads);
    for (const ref of ['PRRT_2', 'PRRC_2', '4504285549']) {
      expect(await gh.replyThread(ctx, 4, ref)).toBe('PRRT_2');
    }
  });

  it("is null for an id the PR's threads don't have", async () => {
    expect(await makeGithubProvider(threads).replyThread(ctx, 4, '123')).toBeNull();
  });

  it('pages through a PR with more threads than one page holds', async () => {
    const afters: unknown[] = [];
    const paged: Gql = async (_cwd, _query, vars) => {
      afters.push(vars.after);
      const second = vars.after === 'C1';
      return {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: !second, endCursor: second ? null : 'C1' },
              nodes: [{ id: second ? 'PRRT_101' : 'PRRT_1', comments: { nodes: [] } }],
            },
          },
        },
      };
    };
    const gh = makeGithubProvider(paged);
    expect(await gh.replyThread(ctx, 4, 'PRRT_101')).toBe('PRRT_101');
    expect(afters).toEqual([undefined, 'C1']);
    expect(await gh.replyThread(ctx, 4, 'PRRT_999')).toBeNull();
  });
});

describe('githubWriteError', () => {
  it('tells a missing scope apart, with the fix', () => {
    for (const msg of [
      'GraphQL: Your token has not been granted the required scopes to execute this query.',
      'GraphQL: Resource not accessible by personal access token (addPullRequestReview)',
      'INSUFFICIENT_SCOPES',
    ]) {
      expect(githubWriteError(new Error(msg))).toEqual({
        kind: 'scope',
        fix: 'gh auth refresh -s repo',
      });
    }
  });

  it('keeps the first line of anything else', () => {
    expect(githubWriteError(new Error('\nGraphQL: Not Found\nmore'))).toEqual({
      kind: 'other',
      message: 'GraphQL: Not Found',
    });
  });
});

describe('listedVerdict', () => {
  // Imported late so the block stays self-contained.
  it('takes reviewDecision where branch protection set one', async () => {
    const { listedVerdict } = await import('../github');
    expect(listedVerdict({ reviewDecision: 'APPROVED' })).toBe('approved');
    expect(listedVerdict({ reviewDecision: 'CHANGES_REQUESTED' })).toBe('changes_requested');
    expect(listedVerdict({ reviewDecision: 'REVIEW_REQUIRED' })).toBe('pending');
  });

  it('reads the latest reviews and open requests without a decision', async () => {
    const { listedVerdict } = await import('../github');
    const reviews = (...states: string[]) => ({ nodes: states.map((state) => ({ state })) });
    expect(listedVerdict({ reviewDecision: null, latestReviews: reviews('APPROVED') })).toBe(
      'approved',
    );
    expect(listedVerdict({ latestReviews: reviews('APPROVED', 'CHANGES_REQUESTED') })).toBe(
      'changes_requested',
    );
    expect(
      listedVerdict({ latestReviews: reviews('COMMENTED'), reviewRequests: { nodes: [{}] } }),
    ).toBe('pending');
    expect(listedVerdict({ latestReviews: reviews('COMMENTED') })).toBeNull();
  });
});
