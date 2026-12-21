import { describe, it, expect, vi } from 'vitest';
import threadsFixture from './fixtures/ado-threads.json';
import prFixture from './fixtures/ado-pr.json';
import type { PrSubmission } from '../types';
import { AdoRequestError } from '@main/services/forge';
import {
  adoCommentRef,
  adoDetailsFrom,
  adoLikeRequest,
  adoLikes,
  adoReplyBody,
  adoRootCommentId,
  adoReviewFrom,
  adoSummaryBody,
  adoThreadBody,
  adoViewerReview,
  adoVote,
  adoWriteError,
  changeTrackingIds,
  latestIteration,
  newestDate,
  makeAdoProvider,
  threadPaths,
  type AdoDeps,
} from '../ado';

const ctx = { organizationUrl: 'https://dev.azure.com/org', project: 'Proj', repository: 'repo' };
const iterations = {
  value: [
    { id: 1, sourceRefCommit: { commitId: 'old' }, commonRefCommit: { commitId: 'base0' } },
    { id: 11, sourceRefCommit: { commitId: 'HEAD11' }, commonRefCommit: { commitId: 'BASE11' } },
    { id: 9, sourceRefCommit: { commitId: 'h9' }, commonRefCommit: { commitId: 'b9' } },
  ],
};
const pr = prFixture;
const checks = [{ name: 'CI', state: 'passing' as const, url: 'https://ci/1' }];
const filesAtHead = new Set(['src/app/moved.ts', 'src/app/unmoved.ts']);

describe('latestIteration', () => {
  it('is the newest iteration, with its head and merge-base', () => {
    expect(latestIteration(iterations)).toEqual({ id: 11, head: 'HEAD11', base: 'BASE11' });
  });

  it('refuses one without its commits, so no view diffs against an empty revision', () => {
    for (const missing of ['sourceRefCommit', 'commonRefCommit'] as const) {
      const partial = { ...iterations.value[1]!, [missing]: undefined };
      expect(() => latestIteration({ value: [partial] }), missing).toThrow(/names no commits/);
    }
    expect(() =>
      latestIteration({ value: [{ id: 2, sourceRefCommit: {}, commonRefCommit: {} }] }),
    ).toThrow(/names no commits/);
  });
});

describe('adoReviewFrom', () => {
  const review = adoReviewFrom(
    { pr, iterations, threads: threadsFixture, me: 'me-id', filesAtHead, checks },
    ctx,
  );

  it('describes the PR from its latest iteration', () => {
    expect(review).toMatchObject({
      provider: 'ado',
      number: 7204,
      title: 'Wire inputs',
      body: 'Why',
      url: 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/7204',
      viewerIsAuthor: false,
      base: 'BASE11',
      head: 'HEAD11',
      verdicts: ['comment', 'approve', 'approve_with_suggestions', 'wait_for_author', 'reject'],
    });
    expect(
      adoReviewFrom({ pr, iterations, threads: [], me: 'author-id', filesAtHead, checks }, ctx)
        .viewerIsAuthor,
    ).toBe(true);
  });

  it('tells a reviewer who declined', () => {
    const [r] = adoReviewFrom(
      {
        pr: { ...pr, reviewers: [{ id: 'x', displayName: 'Fi', vote: 0, hasDeclined: true }] },
        iterations,
        threads: [],
        me: '',
        filesAtHead,
        checks,
      },
      ctx,
    ).reviewers;
    expect(r).toEqual({ name: 'Fi', url: null, state: 'pending', declined: true });
  });

  it('describes who wrote it, where it stands, its branches, reviewers and checks', () => {
    expect(review).toMatchObject({
      author: 'Bo Author',
      state: 'open',
      baseRef: 'main',
      headRef: 'feature/wire-inputs',
      assignees: [],
      checks,
    });
    expect(review.reviewers).toEqual([
      { name: 'Ann Reviewer', url: null, state: 'approved_with_suggestions', required: true },
      { name: 'Cy Lead', url: null, state: 'waiting' },
      { name: '[Proj]\\Proj Team', url: null, state: 'pending', group: true },
      { name: 'Di Ops', url: null, state: 'approved' },
      { name: 'Ed Sec', url: null, state: 'rejected' },
    ]);
    const at = (over: object) =>
      adoReviewFrom(
        { pr: { ...pr, ...over }, iterations, threads: [], me: '', filesAtHead, checks: [] },
        ctx,
      ).state;
    expect(at({ isDraft: true })).toBe('draft');
    expect(at({ status: 'completed' })).toBe('merged');
    expect(at({ status: 'abandoned' })).toBe('closed');
  });

  it('dates it: created, and the newest of its pushes, threads and comments', () => {
    const dated = adoReviewFrom(
      {
        pr: { ...pr, creationDate: '2026-11-01T09:00:00Z' },
        iterations: {
          value: [{ ...iterations.value[1], createdDate: '2026-11-03T00:00:00Z' }],
        },
        threads: [
          { id: 1, lastUpdatedDate: '2026-11-04T00:00:00Z', comments: [] },
          {
            id: 2,
            comments: [{ id: 1, publishedDate: '2026-11-02T00:00:00Z' }],
            lastUpdatedDate: 'not a date',
          },
        ],
        me: '',
        filesAtHead,
        checks: [],
      },
      ctx,
    );
    expect(dated).toMatchObject({
      createdAt: '2026-11-01T09:00:00Z',
      lastActivityAt: '2026-11-04T00:00:00Z',
      authorUrl: null,
    });
    expect(review.createdAt).toBe('');
  });

  it("says whether you're on the reviewer list and haven't voted", () => {
    const asked = (reviewers: { id: string; vote: number }[]) =>
      adoReviewFrom(
        { pr: { ...pr, reviewers }, iterations, threads: [], me: 'me-id', filesAtHead, checks },
        ctx,
      ).viewerIsRequestedReviewer;
    expect(review.viewerIsRequestedReviewer).toBe(false);
    expect(asked([{ id: 'me-id', vote: 0 }])).toBe(true);
    expect(asked([{ id: 'me-id', vote: 10 }])).toBe(false);
    expect(asked([{ id: 'other', vote: 0 }])).toBe(false);
  });

  it("says whether you've commented, by your id; never assigned, ADO has no assignees", () => {
    const thread = (id: string, commentType: number | string = 1) => ({
      id: 1,
      comments: [{ id: 1, content: 'Hm', commentType, author: { id } }],
    });
    const of = (threads: unknown[]) =>
      adoReviewFrom({ pr, iterations, threads, me: 'me-id', filesAtHead, checks }, ctx);
    expect(of([thread('other')])).toMatchObject({
      viewerCommented: false,
      viewerIsAssignee: false,
    });
    expect(of([thread('me-id', 'system')]).viewerCommented).toBe(false);
    expect(of([thread('other'), thread('me-id')]).viewerCommented).toBe(true);
  });

  it('marks each comment yours by your id', () => {
    const threads = [
      { id: 1, comments: [{ id: 1, content: 'Hm', commentType: 1, author: { id: 'other' } }] },
      { id: 2, comments: [{ id: 1, content: 'Hm', commentType: 1, author: { id: 'me-id' } }] },
    ];
    const byViewer = (me: string) =>
      adoReviewFrom({ pr, iterations, threads, me, filesAtHead, checks }, ctx).conversation.map(
        (c) => c.byViewer,
      );
    expect(byViewer('me-id')).toEqual([false, true]);
    expect(byViewer('')).toEqual([false, false]);
  });

  it("marks a service identity's or service principal's comments as an app's", () => {
    const by = (descriptor?: string) => ({
      id: 1,
      comments: [{ id: 1, content: 'Hm', commentType: 1, author: { id: 'x', descriptor } }],
    });
    const threads = [by('aad.person'), by('svc.build'), by('s2s.app'), by()];
    expect(
      adoReviewFrom({ pr, iterations, threads, me: '', filesAtHead, checks }, ctx).conversation.map(
        (c) => c.byBot,
      ),
    ).toEqual([false, true, true, false]);
  });

  it('maps file threads, with tracked positions, sides, resolution and outdated files', () => {
    expect(
      review.threads.map((t) => [
        t.id,
        t.path,
        t.side,
        t.startLine,
        t.line,
        t.resolved,
        t.isOutdated,
      ]),
    ).toEqual([
      ['101', 'src/app/moved.ts', 'RIGHT', 108, 120, false, false],
      ['102', 'src/app/unmoved.ts', 'RIGHT', null, 40, true, false],
      ['103', 'src/app/deleted.ts', 'RIGHT', null, null, true, true],
      ['104', 'src/app/moved.ts', 'LEFT', null, 12, false, false],
    ]);
  });

  it('keeps people’s comments, not deleted ones, with ids unique across threads', () => {
    expect(review.threads[0]!.comments).toEqual([
      {
        id: '101:1',
        author: 'Ann Reviewer',
        authorUrl: null,
        body: 'This can throw.',
        createdAt: '2026-10-10T09:00:00Z',
        url: 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/7204?_a=files&discussionId=101',
        reactions: [{ content: 'LIKE', count: 2, viewerReacted: true }],
        byViewer: false,
        byBot: false,
      },
      expect.objectContaining({
        id: '101:2',
        author: 'Bo Author',
        reactions: [{ content: 'LIKE', count: 1, viewerReacted: false }],
      }),
    ]);
  });

  it('puts general threads in the conversation, oldest first, and drops ADO’s own threads', () => {
    expect(review.conversation.map((c) => c.id)).toEqual(['106:1', '105:1', '105:2']);
    expect(review.conversation[0]!.url).toContain('_a=overview&discussionId=106');
  });

  it("keeps each general comment's thread in its id, which a reply goes to", () => {
    expect(review.conversation.map((c) => adoCommentRef(c.id).threadId)).toEqual([
      '106',
      '105',
      '105',
    ]);
  });

  it('lists the paths threads sit on', () => {
    expect(threadPaths(threadsFixture)).toEqual([
      'src/app/moved.ts',
      'src/app/unmoved.ts',
      'src/app/deleted.ts',
    ]);
  });
});

describe('adoViewerReview', () => {
  const vote = (id: string, date: string) => ({
    properties: { CodeReviewThreadType: { $type: 'System.String', $value: 'VoteUpdate' } },
    comments: [{ id: 1, commentType: 'system', publishedDate: date, author: { id } }],
  });
  const its = (...dates: string[]) => ({
    value: dates.map((createdDate, i) => ({ id: i + 1, createdDate })),
  });

  it('is null without a vote of the viewer', () => {
    const pr = {
      reviewers: [
        { id: 'me', vote: 0 },
        { id: 'ann', vote: 10 },
      ],
    };
    expect(adoViewerReview(pr, its(), { value: [] }, 'me')).toBeNull();
    expect(adoViewerReview(pr, its(), { value: [] }, '')).toBeNull();
  });

  it('dates the vote by its newest VoteUpdate and is stale after a later push', () => {
    const pr = { reviewers: [{ id: 'me', vote: -5 }] };
    const threads = {
      value: [
        vote('me', '2026-11-01T00:00:00Z'),
        vote('me', '2026-11-03T00:00:00Z'),
        vote('ann', '2026-11-09T00:00:00Z'),
      ],
    };
    expect(adoViewerReview(pr, its('2026-10-01T00:00:00Z'), threads, 'me')).toEqual({
      state: 'waiting',
      at: '2026-11-03T00:00:00Z',
      stale: false,
    });
    expect(adoViewerReview(pr, its('2026-11-04T00:00:00Z'), threads, 'me')?.stale).toBe(true);
  });
});

describe('adoLikes', () => {
  it("counts the likes, and whether the viewer's is among them", () => {
    const users = { usersLiked: [{ id: 'a' }, { id: 'me' }] };
    expect(adoLikes(users, 'me')).toEqual([{ content: 'LIKE', count: 2, viewerReacted: true }]);
    expect(adoLikes(users, '')).toEqual([{ content: 'LIKE', count: 2, viewerReacted: false }]);
    expect(adoLikes({ usersLiked: [] }, 'me')).toEqual([]);
    expect(adoLikes({}, 'me')).toEqual([]);
  });
});

describe('adoCommentRef', () => {
  it('splits a comment id into its thread and comment, refusing any other', () => {
    expect(adoCommentRef('106:2')).toEqual({ threadId: '106', commentId: '2' });
    for (const id of ['PRRC_x', '106', '106:', ':2', '1:2:3', 'a:2'])
      expect(() => adoCommentRef(id)).toThrow('Not an Azure DevOps comment id');
  });
});

describe('adoLikeRequest', () => {
  it('puts or deletes the like under the PR, and refuses an id it did not make', () => {
    expect(adoLikeRequest('P/pullRequests/7', '12:3', true)).toEqual({
      path: 'P/pullRequests/7/threads/12/comments/3/likes',
      method: 'PUT',
    });
    expect(adoLikeRequest('P/pullRequests/7', '12:3', false).method).toBe('DELETE');
    expect(() => adoLikeRequest('P', 'PRRC_x', true)).toThrow('Not an Azure DevOps comment id');
  });
});

describe('newestDate', () => {
  it('picks the newest parseable date, as given', () => {
    expect(newestDate(['2026-01-02T00:00:00Z', undefined, 'x', '2026-03-01T00:00:00.000Z'])).toBe(
      '2026-03-01T00:00:00.000Z',
    );
    expect(newestDate([null, ''])).toBe('');
  });
});

describe('ADO request bodies', () => {
  it('anchors a new thread on the right side, ending one past the last line', () => {
    expect(
      adoThreadBody(
        { path: 'src/a.ts', startLine: 10, endLine: 14, lastLineLength: 22, body: 'Hm' },
        { iteration: 11, changeTrackingId: 7 },
      ),
    ).toEqual({
      comments: [{ parentCommentId: 0, content: 'Hm', commentType: 1 }],
      status: 1,
      threadContext: {
        filePath: '/src/a.ts',
        rightFileStart: { line: 10, offset: 1 },
        rightFileEnd: { line: 14, offset: 23 },
      },
      pullRequestThreadContext: {
        changeTrackingId: 7,
        iterationContext: { firstComparingIteration: 11, secondComparingIteration: 11 },
      },
    });
    expect(
      adoThreadBody(
        { path: 'b.ts', startLine: 1, endLine: 1, lastLineLength: 0, body: 'x' },
        { iteration: 1 },
      ),
    ).not.toHaveProperty('pullRequestThreadContext');
  });

  it('anchors a thread on a whole file by its path alone', () => {
    const body = adoThreadBody(
      { path: 'src/a.ts', startLine: null, endLine: null, body: 'Hm' },
      { iteration: 11, changeTrackingId: 7 },
    );
    expect(body.threadContext).toEqual({ filePath: '/src/a.ts' });
    expect(body).toHaveProperty('pullRequestThreadContext.changeTrackingId', 7);
  });

  it("replies under the thread's first comment, and posts the summary closed", () => {
    expect(adoReplyBody('ok', 3)).toEqual({ content: 'ok', parentCommentId: 3, commentType: 1 });
    const thread = (comments: object[]) => ({ comments });
    expect(adoRootCommentId(threadsFixture.value[0])).toBe(1);
    expect(
      adoRootCommentId(
        thread([
          { id: 7, parentCommentId: 4 },
          { id: 4, parentCommentId: 0 },
        ]),
      ),
    ).toBe(4);
    expect(adoRootCommentId(thread([{ id: 9, parentCommentId: 2 }]))).toBe(9);
    expect(() => adoRootCommentId(thread([]))).toThrow();
    expect(adoSummaryBody('LGTM')).toEqual({
      comments: [{ parentCommentId: 0, content: 'LGTM', commentType: 1 }],
      status: 4,
    });
  });

  it('votes per verdict, and casts none for a comment', () => {
    expect(
      (
        ['approve', 'approve_with_suggestions', 'wait_for_author', 'reject', 'comment'] as const
      ).map(adoVote),
    ).toEqual([10, 5, -5, -10, null]);
  });

  it('maps change tracking ids by path', () => {
    const pages = [
      { changeEntries: [{ changeTrackingId: 1, item: { path: '/a.ts' } }] },
      { changeEntries: [{ changeTrackingId: 2, item: { path: '/b/c.ts' } }, { item: {} }] },
    ];
    expect(changeTrackingIds(pages)).toEqual(
      new Map([
        ['a.ts', 1],
        ['b/c.ts', 2],
      ]),
    );
  });

  it('tells a token without write access apart', () => {
    for (const status of [401, 403, 203]) {
      expect(adoWriteError(new AdoRequestError('no', status)).kind).toBe('scope');
    }
    // The sign-in page on a 200: the token refused too.
    expect(adoWriteError(new AdoRequestError('no', 200, 'text/html')).kind).toBe('scope');
    expect(adoWriteError(new AdoRequestError('Server error\nmore', 500))).toEqual({
      kind: 'other',
      message: 'Server error',
    });
    expect(adoWriteError(new Error('boom')).kind).toBe('other');
  });
});

type Call = { path: string; method: string; body?: unknown };

function fakeDeps(failOnCall?: number) {
  const calls: Call[] = [];
  const deps: AdoDeps = {
    request: async (_config, path, options) => {
      const method = options?.method ?? 'GET';
      calls.push({ path, method, body: options?.body });
      if (failOnCall !== undefined && calls.length === failOnCall)
        throw new AdoRequestError('Server error', 500);
      if (path.endsWith('/iterations')) return iterations;
      if (path.endsWith('/workitems')) return { value: [{ id: '42', url: 'x' }] };
      if (path.includes('/_apis/wit/workitems?'))
        return { value: [{ id: 42, fields: { 'System.Title': 'Wire it' } }] };
      if (path.includes('/changes')) {
        return path.endsWith('$skip=0')
          ? { changeEntries: [{ changeTrackingId: 3, item: { path: '/src/a.ts' } }], nextSkip: 1 }
          : { changeEntries: [] };
      }
      if (path.includes('/threads?') || (path.endsWith('/threads') && method === 'GET'))
        return threadsFixture;
      if (method === 'GET' && /\/threads\/\d+$/.test(path))
        return threadsFixture.value.find((t) => path.endsWith(`/threads/${t.id}`)) ?? {};
      if (path.endsWith('/comments'))
        return {
          id: 5,
          parentCommentId: 1,
          content: 'agreed',
          publishedDate: '2026-11-24T10:00:00Z',
          author: { displayName: 'Me' },
        };
      if (/pullRequests\/\d+$/.test(path)) return pr;
      return {};
    },
    getMyId: async () => 'me-id',
    ensureCommits: async () => {},
    filesAtCommit: async () => filesAtHead,
    showFile: async () => 'one\ntwo\nthree four\n',
    checks: async () => checks,
    checksRead: async () => ({ checks, incomplete: false }),
    fetchBranch: async () => {},
    fetchForkHead: async () => {},
    diffStat: async () => null,
    diffHunks: async () => '',
  };
  return { deps, calls };
}

const pctx = {
  cwd: '/repo',
  projectId: 'p1',
  remote: null,
  ado: {
    organizationUrl: 'https://dev.azure.com/org',
    project: 'My Proj',
    auth: { kind: 'pat' as const, pat: 'x' },
    repository: 'repo',
  },
};
const base = 'My%20Proj/_apis/git/repositories/repo/pullRequests/7204';
const submission: PrSubmission = {
  verdict: 'approve_with_suggestions',
  body: 'Looks fine',
  comments: [
    { draftId: 'd1', path: 'src/a.ts', startLine: 2, endLine: 3, body: 'range' },
    { draftId: 'd2', path: 'src/new.ts', startLine: 1, endLine: 1, body: 'not in changes' },
  ],
  replies: [{ draftId: 'd3', threadId: '101', body: 'agreed' }],
};

describe('adoDetailsFrom', () => {
  const raw = { pr, iterations, threads: threadsFixture, me: 'me-id', checks };

  it("is the review but for what git tells: no base, no thread's outdated flag", () => {
    const details = adoDetailsFrom(raw, ctx);
    const review = adoReviewFrom({ ...raw, filesAtHead, changedSince: new Set() }, ctx);
    const { base, threads, ...rest } = review;
    expect(base).toBe('BASE11');
    expect(details).toEqual({
      ...rest,
      threads: details.threads.map((t, i) => {
        const r = threads[i]!;
        // Where git found the thread outdated, it has no line; elsewhere ADO's line stands.
        return {
          ...r,
          isOutdated: null,
          ...(r.isOutdated ? { line: t.line, startLine: t.startLine } : {}),
        };
      }),
    });
    expect(details.threads.every((t) => t.isOutdated === null)).toBe(true);
  });

  it("keeps ADO's tracked line on a thread git would call outdated", () => {
    const gone = adoReviewFrom({ ...raw, filesAtHead: new Set(), changedSince: new Set() }, ctx);
    const details = adoDetailsFrom(raw, ctx);
    const i = gone.threads.findIndex((t) => t.side === 'RIGHT');
    expect(gone.threads[i]).toMatchObject({ isOutdated: true, line: null, startLine: null });
    expect(details.threads[i]?.line).not.toBeNull();
  });
});

describe('adoProvider', () => {
  it('tells a PR as ADO does, without a git call', async () => {
    const { deps } = fakeDeps();
    const git: string[] = [];
    const noGit: AdoDeps = {
      ...deps,
      ensureCommits: async () => void git.push('ensureCommits'),
      filesAtCommit: async () => (git.push('filesAtCommit'), filesAtHead),
      diffHunks: async () => (git.push('diffHunks'), ''),
      diffStat: async () => (git.push('diffStat'), null),
    };
    const details = await makeAdoProvider(noGit).details(pctx, 7204);
    expect(git).toEqual([]);
    expect(details).not.toHaveProperty('base');
    expect(details).not.toHaveProperty('baseTip');
    expect(details.issues).toEqual([
      {
        number: 42,
        title: 'Wire it',
        url: 'https://dev.azure.com/org/My%20Proj/_workitems/edit/42',
      },
    ]);
  });

  it('loads the details with what git adds: the base, the base tip and outdated threads', async () => {
    const { deps } = fakeDeps();
    const forge = makeAdoProvider(deps);
    const [details, review] = await Promise.all([
      forge.details(pctx, 7204),
      forge.load(pctx, 7204),
    ]);
    const { base, baseTip, threads, ...rest } = review;
    const { threads: detailThreads, ...detailRest } = details;
    expect(rest).toEqual(detailRest);
    expect([base, baseTip]).toEqual(['BASE11', null]);
    expect(threads.map((t) => t.id)).toEqual(detailThreads.map((t) => t.id));
  });

  it('loads threads tracked onto the latest iteration', async () => {
    const { deps, calls } = fakeDeps();
    const review = await makeAdoProvider(deps).load(pctx, 7204);
    expect(calls.map((c) => c.path)).toContain(`${base}/threads?$iteration=11&$baseIteration=0`);
    expect(review.head).toBe('HEAD11');
    expect(review.checks).toEqual(checks);
  });

  it('lists the linked work items, linked to their pages', async () => {
    const { deps, calls } = fakeDeps();
    const review = await makeAdoProvider(deps).load(pctx, 7204);
    expect(calls.map((c) => c.path)).toContain(
      'My%20Proj/_apis/wit/workitems?ids=42&fields=System.Title',
    );
    expect(review.issues).toEqual([
      {
        number: 42,
        title: 'Wire it',
        url: 'https://dev.azure.com/org/My%20Proj/_workitems/edit/42',
      },
    ]);
  });

  it('loads without work items when ADO refuses them', async () => {
    const { deps } = fakeDeps();
    const refusing: AdoDeps = {
      ...deps,
      request: async (config, path, options) => {
        if (path.endsWith('/workitems')) throw new AdoRequestError('no', 401);
        return deps.request(config, path, options);
      },
    };
    expect((await makeAdoProvider(refusing).load(pctx, 7204)).issues).toEqual([]);
  });

  it("loads without your id when ADO won't say it, warning once, not every reload", async () => {
    const { deps } = fakeDeps();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const forge = makeAdoProvider({
        ...deps,
        getMyId: async () => Promise.reject(new Error('no')),
      });
      const review = await forge.load(pctx, 7204);
      await forge.load(pctx, 7204);
      expect(review.viewerCommented).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('fetches and names the target tip the PR was last merged against', async () => {
    const { deps } = fakeDeps();
    const fetched: string[][] = [];
    const withTip: AdoDeps = {
      ...deps,
      request: async (config, path, options) =>
        /pullRequests\/\d+$/.test(path)
          ? { ...pr, lastMergeTargetCommit: { commitId: 'TIP' } }
          : deps.request(config, path, options),
      ensureCommits: async (_cwd, shas) => void fetched.push(shas),
    };
    const review = await makeAdoProvider(withTip).load(pctx, 7204);
    expect(review.baseTip).toBe('TIP');
    // Then, on its own, the commit an earlier iteration's thread was left on.
    expect(fetched).toEqual([[review.base, 'HEAD11', 'TIP'], ['h9']]);
  });

  it('posts comments, replies, the vote and the summary, in that order', async () => {
    const { deps, calls } = fakeDeps();
    expect(await makeAdoProvider(deps).submit(pctx, 7204, submission)).toEqual({
      postedDraftIds: ['d1', 'd2', 'd3'],
    });
    const writes = calls.filter((c) => c.method !== 'GET');
    expect(writes.map((c) => `${c.method} ${c.path.replace(base, '')}`)).toEqual([
      'POST /threads',
      'POST /threads',
      'POST /threads/101/comments',
      'PUT /reviewers/me-id',
      'POST /threads',
    ]);
    expect(writes[0]!.body).toMatchObject({
      threadContext: { rightFileEnd: { line: 3, offset: 11 } },
      pullRequestThreadContext: { changeTrackingId: 3 },
    });
    expect(writes[1]!.body).not.toHaveProperty('pullRequestThreadContext');
    expect(writes[2]!.body).toEqual(adoReplyBody('agreed', 1));
    expect(writes[3]!.body).toEqual({ vote: 5 });
    expect(writes[4]!.body).toEqual(adoSummaryBody('Looks fine'));
  });

  it('posts a comment on a whole file by its path alone, reading no file for it', async () => {
    const { deps, calls } = fakeDeps();
    const showFile = vi.fn(deps.showFile);
    const onFile: PrSubmission = {
      ...submission,
      comments: [{ draftId: 'f', path: 'src/a.ts', startLine: null, endLine: null, body: 'all' }],
    };
    await makeAdoProvider({ ...deps, showFile }).submit(pctx, 7204, onFile);
    const thread = calls.find((c) => c.method === 'POST' && c.path.endsWith('/threads'));
    expect(thread!.body).toMatchObject({ threadContext: { filePath: '/src/a.ts' } });
    expect(showFile).not.toHaveBeenCalled();
  });

  it('stops at the first failure and reports what posted', async () => {
    // GETs: iterations, changes ×2; then POST d1 (4), POST d2 (5), the
    // reply's thread (6), the reply (7) fails.
    const { deps } = fakeDeps(7);
    const result = await makeAdoProvider(deps).submit(pctx, 7204, submission);
    expect(result).toEqual({
      postedDraftIds: ['d1', 'd2'],
      error: { kind: 'other', message: 'Comments posted; Server error' },
    });
  });

  it('casts no vote for a plain comment', async () => {
    const { deps, calls } = fakeDeps();
    await makeAdoProvider(deps).submit(pctx, 7204, { ...submission, verdict: 'comment' });
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it("posts a reply at once under the thread's first comment", async () => {
    const { deps, calls } = fakeDeps();
    const comment = await makeAdoProvider(deps).reply(pctx, 7204, '101', 'agreed');
    expect(calls).toEqual([
      { path: `${base}/threads/101`, method: 'GET', body: undefined },
      {
        path: `${base}/threads/101/comments`,
        method: 'POST',
        body: adoReplyBody('agreed', 1),
      },
    ]);
    expect(comment).toEqual({
      id: '101:5',
      author: 'Me',
      authorUrl: null,
      reactions: [],
      byViewer: true,
      byBot: false,
      body: 'agreed',
      createdAt: '2026-11-24T10:00:00Z',
      url: 'https://dev.azure.com/org/My Proj/_git/repo/pullrequest/7204?_a=files&discussionId=101',
    });
  });

  it("replies to a general comment in its thread, under the thread's first comment", async () => {
    const { deps, calls } = fakeDeps();
    const to = { id: '105:2', author: 'Bo Author', body: 'Thanks!' };
    const comment = await makeAdoProvider(deps).replyGeneral(pctx, 7204, to, 'agreed');
    expect(calls).toEqual([
      { path: `${base}/threads/105`, method: 'GET', body: undefined },
      { path: `${base}/threads/105/comments`, method: 'POST', body: adoReplyBody('agreed', 1) },
    ]);
    expect(comment).toMatchObject({ id: '105:5', body: 'agreed' });
    expect(comment.url).toContain('_a=overview&discussionId=105');
  });

  it('refuses a general reply to a comment id it did not make, posting nothing', async () => {
    const { deps, calls } = fakeDeps();
    const to = { id: 'IC_1', author: 'a', body: 'b' };
    await expect(makeAdoProvider(deps).replyGeneral(pctx, 7204, to, 'x')).rejects.toThrow(
      'Not an Azure DevOps comment id',
    );
    expect(calls).toEqual([]);
  });

  it("likes and unlikes a comment, by its thread's and its own id", async () => {
    const { deps, calls } = fakeDeps();
    await makeAdoProvider(deps).react(pctx, 7204, '101:2', 'LIKE', true);
    await makeAdoProvider(deps).react(pctx, 7204, '101:2', 'LIKE', false);
    expect(calls).toEqual([
      { path: `${base}/threads/101/comments/2/likes`, method: 'PUT', body: undefined },
      { path: `${base}/threads/101/comments/2/likes`, method: 'DELETE', body: undefined },
    ]);
    await expect(makeAdoProvider(deps).react(pctx, 7204, '101:2', 'HEART', true)).rejects.toThrow(
      'only likes',
    );
  });

  it('resolves and reactivates a thread', async () => {
    const { deps, calls } = fakeDeps();
    await makeAdoProvider(deps).setResolved(pctx, 7204, '101', true);
    await makeAdoProvider(deps).setResolved(pctx, 7204, '101', false);
    expect(calls).toEqual([
      { path: `${base}/threads/101`, method: 'PATCH', body: { status: 'fixed' } },
      { path: `${base}/threads/101`, method: 'PATCH', body: { status: 'active' } },
    ]);
  });

  it("finds a person's thread by its id or a comment's, not a system or deleted one", async () => {
    const ado = makeAdoProvider(fakeDeps().deps);
    expect(await ado.replyThread(pctx, 7204, '101')).toBe('101');
    // The PR view's own comment id, "<thread>:<comment>", names its thread.
    expect(await ado.replyThread(pctx, 7204, '101:2')).toBe('101');
    for (const ref of ['201', '204', '999']) {
      expect(await ado.replyThread(pctx, 7204, ref)).toBeNull();
    }
  });
});
