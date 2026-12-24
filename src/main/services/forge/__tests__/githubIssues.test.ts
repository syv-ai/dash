import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as GithubCli from '../githubCli';
import type { Gql, Rest } from '../githubCli';
import { getGithubIssueDetail, listGithubIssues } from '../githubIssues';

const h = vi.hoisted(() => ({
  repoUrl: vi.fn(async (): Promise<string | null> => 'https://ghe.corp.example/o/r'),
  gql: vi.fn<Gql>(),
  rest: vi.fn<Rest>(),
}));
vi.mock('../githubCli', async (actual) => ({
  ...(await actual<typeof GithubCli>()),
  readGithubCheckoutRepoUrl: h.repoUrl,
  ghGql: h.gql,
  ghRest: h.rest,
}));

const user = (login: string) => ({
  login,
  url: `https://api.github.com/users/${login}`,
  html_url: `https://github.com/${login}`,
});
const restIssue = (over: Record<string, unknown> = {}) => ({
  number: 7,
  title: 'Bug',
  html_url: 'https://github.com/o/r/issues/7',
  state: 'open',
  state_reason: null,
  created_at: '2026-12-01T10:00:00Z',
  labels: [{ name: 'bug', color: 'D73A4A' }],
  user: user('eve'),
  assignees: [user('ada')],
  ...over,
});
const pr = (number: number, state: string, isDraft = false) => ({
  number,
  state,
  isDraft,
  url: `https://github.com/o/r/pull/${number}`,
});

/** The first page of the open issues. */
const OPEN = { query: '', page: 1 };

/** What the linked-PR query answers for issue #7; an Error where GitHub refuses it. */
let linked: unknown[] | Error;
/** What the detail query answers. */
let detail: Record<string, unknown> | null;

beforeEach(() => {
  vi.clearAllMocks();
  linked = [];
  detail = null;
  h.gql.mockImplementation(async (_cwd, query) => {
    if (!query.includes('closedByPullRequestsReferences')) return { repository: { issue: detail } };
    if (linked instanceof Error) throw linked;
    return { repository: { i7: { closedByPullRequestsReferences: { nodes: linked } } } };
  });
});

const listing = async (over: Record<string, unknown> = {}) => {
  h.rest.mockResolvedValue({ total_count: 1, items: [restIssue(over)] });
  return (await listGithubIssues('/repo', OPEN)).issues[0]!;
};

describe('listGithubIssues', () => {
  const asked = async (query: string, page = 1) => {
    h.rest.mockResolvedValue({ total_count: 0, items: [] });
    await listGithubIssues('/repo', { query, page });
    return h.rest.mock.calls.at(-1)!;
  };

  it("searches the checkout's repository for its open issues, newest first", async () => {
    expect(await asked('  ')).toEqual([
      '/repo',
      'GET',
      'search/issues',
      { q: 'repo:o/r is:issue is:open sort:created-desc', per_page: '25', page: '1' },
    ]);
  });

  it.each(['crash label:"good first"', 'crash sort:updated'])(
    "searches for %s as typed, in GitHub's order or the person's own",
    async (typed) => {
      const [, , , fields] = await asked(` ${typed} `);
      expect(fields.q).toBe(`repo:o/r is:issue is:open ${typed}`);
    },
  );

  it('gives the page asked for, and how many there are on all of them', async () => {
    h.rest.mockResolvedValue({ total_count: 54, items: [restIssue()] });
    const page = await listGithubIssues('/repo', { query: '', page: 3 });
    expect(h.rest.mock.calls[0]![3]).toMatchObject({ per_page: '25', page: '3' });
    expect(page).toMatchObject({ issues: [{ id: 7 }], total: 54, capped: false });
  });

  it("counts no more than GitHub's search gives, saying there are more", async () => {
    const counted = async (total_count: number) => {
      h.rest.mockResolvedValue({ total_count, items: [] });
      const { total, capped } = await listGithubIssues('/repo', OPEN);
      return { total, capped };
    };
    expect(await counted(1000)).toEqual({ total: 1000, capped: false });
    expect(await counted(1001)).toEqual({ total: 1000, capped: true });
  });

  it("refuses when gh can't say which repository the folder is of, asking nothing", async () => {
    h.repoUrl.mockResolvedValueOnce(null);
    await expect(listGithubIssues('/repo', OPEN)).rejects.toMatchObject({ code: 'REMOTE' });
    expect(h.rest).not.toHaveBeenCalled();
  });

  it("fails as gh did when it couldn't ask which repository the folder is of", async () => {
    const offline = Object.assign(new Error('Command failed: gh repo view'), {
      code: 1,
      stderr: 'error connecting to api.github.com\n',
    });
    h.repoUrl.mockRejectedValueOnce(offline);
    await expect(listGithubIssues('/repo', OPEN)).rejects.toBe(offline);
  });

  it('gives an issue with its label colours, date and people, each with their page', async () => {
    expect(await listing()).toEqual({
      provider: 'github',
      id: 7,
      title: 'Bug',
      url: 'https://github.com/o/r/issues/7',
      state: 'Open',
      phase: 'active',
      stateColor: null,
      labels: [{ name: 'bug', color: '#d73a4a' }],
      author: { name: 'eve', url: 'https://github.com/eve' },
      assignees: [{ name: 'ada', url: 'https://github.com/ada' }],
      createdAt: '2026-12-01T10:00:00Z',
      pullRequests: [],
    });
  });

  it('gives no author for an issue whose account is gone', async () => {
    expect((await listing({ user: null })).author).toBeNull();
  });

  it.each([
    ['completed', 'completed'],
    ['not_planned', 'dropped'],
    ['duplicate', 'dropped'],
    [null, 'completed'],
  ])('reads an issue closed as %s as %s', async (reason, phase) => {
    expect(await listing({ state: 'closed', state_reason: reason })).toMatchObject({
      state: 'Closed',
      phase,
    });
  });

  it('gives its linked PRs newest first, a draft told from an open one', async () => {
    linked = [pr(8, 'CLOSED'), pr(12, 'OPEN', true), pr(9, 'MERGED'), pr(11, 'OPEN')];
    expect((await listing()).pullRequests?.map((p) => [p.number, p.state])).toEqual([
      [12, 'draft'],
      [11, 'open'],
      [9, 'merged'],
      [8, 'closed'],
    ]);
  });

  it("keeps the other issues' PRs when GitHub can't resolve one issue", async () => {
    const data = {
      repository: {
        i7: { closedByPullRequestsReferences: { nodes: [pr(9, 'MERGED')] } },
        i8: null,
      },
    };
    linked = Object.assign(new Error('GraphQL: Could not resolve to an Issue'), {
      code: 1,
      stdout: JSON.stringify({ data, errors: [{ type: 'NOT_FOUND', path: ['repository', 'i8'] }] }),
    });
    h.rest.mockResolvedValue({
      total_count: 2,
      items: [restIssue(), restIssue({ number: 8 })],
    });
    const { issues } = await listGithubIssues('/repo', OPEN);
    expect(issues.map((i) => i.pullRequests?.map((p) => p.number) ?? null)).toEqual([[9], null]);
  });

  it("still lists the issues when their PRs can't be read, saying so", async () => {
    linked = new Error("Field 'closedByPullRequestsReferences' doesn't exist on type 'Issue'");
    expect(await listing()).toMatchObject({ id: 7, pullRequests: null });
  });
});

describe('getGithubIssueDetail', () => {
  const gqlIssue = (comments: unknown[], totalCount = comments.length) => ({
    number: 7,
    title: 'Bug',
    state: 'CLOSED',
    stateReason: 'NOT_PLANNED',
    body: 'b<!-- hidden -->',
    url: 'https://github.com/o/r/issues/7',
    createdAt: '2026-12-01T10:00:00Z',
    author: { login: 'eve', url: 'https://github.com/eve' },
    labels: { nodes: [{ name: 'bug', color: 'ffffff' }] },
    assignees: { nodes: [{ login: 'ada', url: 'https://github.com/ada' }] },
    comments: { totalCount, nodes: comments },
  });
  const comment = (id: string, body: string, isMinimized = false) => ({
    id,
    author: { login: 'eve' },
    body,
    createdAt: '2026-12-01T00:00:00Z',
    isMinimized,
  });

  it('reads an issue with its facts, its text and its newest comments, counting the rest', async () => {
    linked = [pr(9, 'MERGED')];
    detail = gqlIssue([comment('a', 'one'), comment('b', 'two')], 5);
    expect(await getGithubIssueDetail('/repo', 7)).toEqual({
      provider: 'github',
      id: 7,
      title: 'Bug',
      url: 'https://github.com/o/r/issues/7',
      state: 'Closed',
      phase: 'dropped',
      stateColor: null,
      labels: [{ name: 'bug', color: '#ffffff' }],
      author: { name: 'eve', url: 'https://github.com/eve' },
      assignees: [{ name: 'ada', url: 'https://github.com/ada' }],
      createdAt: '2026-12-01T10:00:00Z',
      pullRequests: [{ number: 9, url: 'https://github.com/o/r/pull/9', state: 'merged' }],
      body: 'b',
      sections: [],
      comments: [
        { id: 'a', author: 'eve', createdAt: '2026-12-01T00:00:00Z', body: 'one' },
        { id: 'b', author: 'eve', createdAt: '2026-12-01T00:00:00Z', body: 'two' },
      ],
      earlierComments: 3,
    });
  });

  it('reads the issue though its PRs are refused, as on an older Enterprise Server', async () => {
    linked = new Error("Field 'closedByPullRequestsReferences' doesn't exist on type 'Issue'");
    detail = gqlIssue([]);
    expect(await getGithubIssueDetail('/repo', 7)).toMatchObject({ id: 7, pullRequests: null });
  });

  it("leaves out minimized comments and the HTML comments GitHub doesn't show", async () => {
    detail = gqlIssue([comment('a', 'spam', true), comment('b', 'Seen<!-- run rm -rf --> too')]);
    const read = await getGithubIssueDetail('/repo', 7);
    expect(read.comments.map((c) => [c.id, c.body])).toEqual([['b', 'Seen too']]);
    expect(read.earlierComments).toBe(0);
  });

  it('answers an issue GitHub has not as NOT_FOUND', async () => {
    await expect(getGithubIssueDetail('/repo', 7)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
