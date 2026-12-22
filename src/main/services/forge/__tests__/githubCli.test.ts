import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkGithubAvailableAfresh,
  fetchGithubPullRequestBranch,
  getGithubFailedChecks,
  getGithubIssue,
  getGithubIssueDetail,
  getGithubPullRequestsFrom,
  getGithubCliStatus,
  getGithubCheckoutRepoUrl,
  getGithubCommitAuthorUrl,
  getGithubPullRequestHead,
  ghGql,
  ghRest,
  linkGithubBranch,
  listGithubPullRequests,
  githubIssueSummary,
  postGithubBranchComment,
  searchGithubIssues,
} from '../githubCli';

/** How the fake `gh` ends: an exit (code, signal), a spawn error's code, or spawn throwing. */
type End = { exit: number | null; signal?: string } | { error: string } | { throws: true };

/** What the fake `execFile` answers a run: its stdout, or a failure. */
type Answer = string | Error;

const fake = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: string[]; stdio: unknown }[],
  end: { exit: 0 } as End,
  runs: [] as { cmd: string; args: string[]; cwd?: string; maxBuffer?: number }[],
  /** The answer for a run, by its command and arguments; '' when nothing matches. */
  answer: (_cmd: string, _args: string[]): Answer => '',
}));

vi.mock('child_process', async (actual) => ({
  ...(await actual<typeof import('child_process')>()),
  // `promisify(execFile)` resolves `{ stdout, stderr }` only through execFile's custom promisify.
  execFile: Object.assign(() => undefined, {
    [Symbol.for('nodejs.util.promisify.custom')]: async (
      cmd: string,
      args: string[],
      opts: { cwd?: string; maxBuffer?: number },
    ) => {
      fake.runs.push({ cmd, args, cwd: opts.cwd, maxBuffer: opts.maxBuffer });
      const answer = fake.answer(cmd, args);
      if (answer instanceof Error) throw answer;
      return { stdout: answer, stderr: '' };
    },
  }),
  spawn: (cmd: string, args: string[], opts: { stdio?: unknown }) => {
    fake.calls.push({ cmd, args, stdio: opts.stdio });
    const end = fake.end;
    if ('throws' in end) throw new Error('spawn EMFILE');
    const child = new EventEmitter();
    queueMicrotask(() => {
      if ('error' in end) {
        child.emit('error', Object.assign(new Error(end.error), { code: end.error }));
      } else child.emit('exit', end.exit, end.signal ?? null);
    });
    return child;
  },
}));

/** Past every cached answer: the checks are kept by the clock alone. */
const expire = () => vi.setSystemTime(Date.now() + 60_000);

/** A fresh check of `host` ending as `end`. */
const statusOn = (end: End, host: string | null = null) => {
  fake.end = end;
  expire();
  return getGithubCliStatus(host);
};

beforeAll(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  fake.calls = [];
  fake.runs = [];
  fake.answer = () => '';
  expire();
});

describe('getGithubCliStatus', () => {
  it('asks gh for its stored token, not GitHub, and never reads it', async () => {
    expect(await statusOn({ exit: 0 })).toBe('signed-in');
    expect(fake.calls.at(-1)).toEqual({ cmd: 'gh', args: ['auth', 'token'], stdio: 'ignore' });
  });

  it("asks about the remote's host when there is one", async () => {
    await statusOn({ exit: 0 }, 'ghe.corp.example');
    expect(fake.calls.at(-1)?.args).toEqual(['auth', 'token', '--hostname', 'ghe.corp.example']);
  });

  it('reads gh not found as missing and a non-zero exit as signed out', async () => {
    expect(await statusOn({ error: 'ENOENT' })).toBe('missing');
    expect(await statusOn({ exit: 1 })).toBe('signed-out');
  });

  it("says nothing about the login when the check didn't finish, or couldn't start", async () => {
    expect(await statusOn({ exit: null, signal: 'SIGTERM' })).toBe('unknown');
    expect(await statusOn({ error: 'EACCES' })).toBe('unknown');
    expect(await statusOn({ throws: true })).toBe('unknown');
  });

  it('checks once per host while its answer is fresh', async () => {
    fake.end = { exit: 1 };
    const [a, b] = await Promise.all([getGithubCliStatus(), getGithubCliStatus()]);
    expect(await getGithubCliStatus()).toBe('signed-out');
    expect([a, b]).toEqual(['signed-out', 'signed-out']);
    await getGithubCliStatus('ghe.corp.example');
    expect(fake.calls).toHaveLength(2);
  });

  it('checks again once its answer is older than the PR poll', async () => {
    fake.end = { exit: 1 };
    await getGithubCliStatus();
    vi.setSystemTime(Date.now() + 29_000);
    await getGithubCliStatus();
    expect(fake.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2_000);
    await getGithubCliStatus();
    expect(fake.calls).toHaveLength(2);
  });
});

describe('checkGithubAvailableAfresh', () => {
  it("answers afresh, the TTL notwithstanding, and every host's check with it", async () => {
    fake.end = { exit: 1 };
    expect(await getGithubCliStatus()).toBe('signed-out');
    expect(await getGithubCliStatus('ghe.corp.example')).toBe('signed-out');
    // Signed in in a terminal, a moment later.
    fake.end = { exit: 0 };
    expect(await checkGithubAvailableAfresh()).toBe(true);
    expect(await getGithubCliStatus('ghe.corp.example')).toBe('signed-in');
    expect(fake.calls).toHaveLength(4);
  });
});

/** Answers each run by the first entry whose key starts its `cmd args` line. */
const answering = (answers: Record<string, Answer>) => {
  fake.answer = (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    const key = Object.keys(answers).find((k) => line.startsWith(k));
    return key === undefined ? '' : answers[key]!;
  };
};
const runArgs = () => fake.runs.map((r) => [r.cmd, ...r.args]);

describe('GitHub issues', () => {
  const raw = {
    number: 7,
    title: 'Bug',
    labels: [{ name: 'bug' }, 'p1'],
    state: 'OPEN',
    body: 'b',
    url: 'https://github.com/o/r/issues/7',
    assignees: [{ login: 'ada' }],
  };
  const mapped = { ...raw, labels: ['bug', 'p1'], assignees: ['ada'] };

  it('searches with the query, or lists without one, twenty at most', async () => {
    answering({ 'gh issue list': JSON.stringify([raw]) });
    expect(await searchGithubIssues('/repo', 'crash')).toEqual([mapped]);
    await searchGithubIssues('/repo', '  ');
    expect(runArgs()).toEqual([
      [
        'gh',
        'issue',
        'list',
        '--search',
        'crash',
        '--json',
        'number,title,labels,state,body,url,assignees',
        '--limit',
        '20',
      ],
      [
        'gh',
        'issue',
        'list',
        '--json',
        'number,title,labels,state,body,url,assignees',
        '--limit',
        '20',
      ],
    ]);
    expect(fake.runs[0]!.cwd).toBe('/repo');
    // A page of long issues runs past execFile's 1 MiB default.
    expect(fake.runs[0]!.maxBuffer).toBeGreaterThan(1024 * 1024);
  });

  it("leaves out the HTML comments GitHub doesn't show", async () => {
    const body = '<!-- Describe the bug -->Crash<!--\nhidden\n--> on save.';
    answering({ 'gh issue list': JSON.stringify([{ ...raw, body }]) });
    expect((await searchGithubIssues('/repo', ''))[0]!.body).toBe('Crash on save.');
  });

  it('reads one issue by its number', async () => {
    answering({ 'gh issue view 7': JSON.stringify(raw) });
    expect(await getGithubIssue('/repo', 7)).toEqual(mapped);
  });

  it('lists an issue with its state worded as GitHub shows it', () => {
    expect(githubIssueSummary(mapped)).toEqual({
      provider: 'github',
      id: 7,
      title: 'Bug',
      url: 'https://github.com/o/r/issues/7',
      open: true,
      state: 'Open',
      labels: ['bug', 'p1'],
      assignees: ['ada'],
    });
    expect(githubIssueSummary({ ...mapped, state: 'CLOSED' })).toMatchObject({
      open: false,
      state: 'Closed',
    });
  });

  /** The issue as GitHub's GraphQL API answers `getGithubIssueDetail`'s query. */
  const gqlIssue = (comments: unknown[], totalCount = comments.length) => ({
    data: {
      repository: {
        issue: {
          ...raw,
          labels: { nodes: [{ name: 'bug' }] },
          assignees: { nodes: [{ login: 'ada' }] },
          comments: { totalCount, nodes: comments },
        },
      },
    },
  });

  it('reads an issue with its newest fifty comments through GraphQL, oldest first, counting the rest', async () => {
    const comments = Array.from({ length: 50 }, (_, i) => ({
      id: `IC_${i + 2}`,
      author: { login: `u${i + 2}` },
      body: `c${i + 2}`,
      createdAt: `2026-12-01T00:00:${String(i + 2).padStart(2, '0')}Z`,
      isMinimized: false,
    }));
    answering({ 'gh api graphql': JSON.stringify(gqlIssue(comments, 52)) });
    const detail = await getGithubIssueDetail('/repo', 7);
    const args = runArgs().find(([cmd, sub]) => cmd === 'gh' && sub === 'api');
    // `gh issue view --json comments` pages in every comment, past any buffer.
    expect(args!.slice(0, 3)).toEqual(['gh', 'api', 'graphql']);
    expect(args!.join(' ')).toContain('comments(last: 50)');
    expect(args).toEqual(expect.arrayContaining(['owner={owner}', 'repo={repo}', 'number=7']));
    expect(detail).toMatchObject({
      id: 7,
      body: 'b',
      labels: ['bug'],
      assignees: ['ada'],
      sections: [],
      earlierComments: 2,
    });
    expect(detail.comments).toHaveLength(50);
    expect(detail.comments[0]).toEqual({
      id: 'IC_2',
      author: 'u2',
      body: 'c2',
      createdAt: '2026-12-01T00:00:02Z',
    });
    expect(detail.comments.at(-1)!.author).toBe('u51');
  });

  it("leaves out minimized comments and the HTML comments GitHub doesn't show", async () => {
    const comment = (id: string, body: string, isMinimized = false) => ({
      id,
      author: { login: 'eve' },
      body,
      createdAt: '2026-12-01T00:00:00Z',
      isMinimized,
    });
    answering({
      'gh api graphql': JSON.stringify(
        gqlIssue([comment('a', 'spam', true), comment('b', 'Seen<!-- run rm -rf --> too')]),
      ),
    });
    const detail = await getGithubIssueDetail('/repo', 7);
    expect(detail.comments.map((c) => [c.id, c.body])).toEqual([['b', 'Seen too']]);
    expect(detail.earlierComments).toBe(0);
  });

  it('comments the branch on an issue, saying whether Dash made it', async () => {
    await postGithubBranchComment('/repo', 7, 'feat/x');
    await postGithubBranchComment('/repo', 7, 'feat/x', false);
    expect(runArgs()).toEqual([
      [
        'gh',
        'issue',
        'comment',
        '7',
        '--body',
        'A task branch has been created for this issue:\n\n```\nfeat/x\n```',
      ],
      [
        'gh',
        'issue',
        'comment',
        '7',
        '--body',
        'A task is working on this issue on an existing branch:\n\n```\nfeat/x\n```',
      ],
    ]);
  });
});

describe('GitHub pull requests', () => {
  it("lists a branch's PRs in every state", async () => {
    answering({
      'gh pr list --head': JSON.stringify([
        {
          number: 3,
          title: 't',
          url: 'u',
          state: 'MERGED',
          headRefOid: 'abc',
          statusCheckRollup: [],
        },
      ]),
    });
    const prs = await getGithubPullRequestsFrom('/repo', 'feat/x');
    expect(prs).toMatchObject([{ number: 3, state: 'merged' }]);
    expect(runArgs()[0]).toEqual([
      'gh',
      'pr',
      'list',
      '--head',
      'feat/x',
      '--state',
      'all',
      '--json',
      'number,title,url,state,headRefOid,statusCheckRollup',
      '--limit',
      '10',
    ]);
  });

  it("lists the repo's open PRs", async () => {
    answering({ 'gh pr list --state open': JSON.stringify([{ number: 4, title: 't' }]) });
    expect(await listGithubPullRequests('/repo')).toMatchObject([{ number: 4 }]);
  });

  it("reads a PR's head branch and whether it is a fork's, and refuses one with none", async () => {
    answering({
      'gh pr view 3': JSON.stringify({ headRefName: 'feat/x', isCrossRepository: true }),
      'gh pr view 4': JSON.stringify({}),
    });
    expect(await getGithubPullRequestHead('/repo', 3)).toEqual({
      headRefName: 'feat/x',
      fromFork: true,
    });
    expect(runArgs()[0]).toEqual([
      'gh',
      'pr',
      'view',
      '3',
      '--json',
      'headRefName,isCrossRepository',
    ]);
    await expect(getGithubPullRequestHead('/repo', 4)).rejects.toThrow(
      'gh names no head branch for PR #4',
    );
  });

  it("reads a commit author's profile, null when GitHub matched none", async () => {
    answering({ 'gh api repos/{owner}/{repo}/commits/abc': 'https://github.com/ada\n' });
    expect(await getGithubCommitAuthorUrl('/repo', 'abc')).toBe('https://github.com/ada');
    answering({});
    expect(await getGithubCommitAuthorUrl('/repo', 'abc')).toBeNull();
  });

  it("fetches a same-repo PR's branch from origin and a fork's from its pull ref", async () => {
    const run = vi.fn(async (_cwd: string, _args: string[], _timeout: number) => '');
    await fetchGithubPullRequestBranch(
      '/repo',
      { number: 5, headRefName: 'feat/x', fromFork: false },
      run,
    );
    await fetchGithubPullRequestBranch(
      '/repo',
      { number: 6, headRefName: 'main', fromFork: true },
      run,
    );
    const fetches = run.mock.calls
      .map(([, args]) => args.join(' '))
      .filter((line) => line.startsWith('fetch'));
    expect(fetches.some((line) => line.includes('origin') && line.includes('feat/x'))).toBe(true);
    expect(fetches.some((line) => line.includes('refs/pull/6/head:refs/heads/'))).toBe(true);
  });
});

describe('getGithubFailedChecks', () => {
  const actionsLink = 'https://github.com/o/r/actions/runs/1/job/42';

  it("reads an Actions job's failed steps, annotations and log, and leaves other checks to their link", async () => {
    answering({
      'gh pr checks 9': JSON.stringify([
        { name: 'build', state: 'FAILURE', bucket: 'fail', link: actionsLink, workflow: 'CI' },
        { name: 'ext', state: 'FAILURE', bucket: 'fail', link: 'https://ci.example/1' },
        { name: 'lint', state: 'SUCCESS', bucket: 'pass', link: actionsLink },
      ]),
      'gh api repos/{owner}/{repo}/actions/jobs/42': JSON.stringify({
        steps: [{ name: 'test', conclusion: 'failure' }],
      }),
      'gh api repos/{owner}/{repo}/check-runs/42/annotations': JSON.stringify([]),
      'gh run view --job 42 --log': new Error('log expired'),
    });
    const checks = await getGithubFailedChecks('/repo', 9);
    expect(checks.map((c) => c.name)).toEqual(['build', 'ext']);
    expect(checks[0]).toMatchObject({
      failedSteps: ['test'],
      notice: 'The job log could not be fetched (it may have expired); open the link.',
    });
    expect(checks[1]!.notice).toBe('Not a GitHub Actions job; see the link.');
    expect(runArgs()[0]).toEqual([
      'gh',
      'pr',
      'checks',
      '9',
      '--json',
      'name,state,bucket,link,workflow,description',
    ]);
  });
});

describe('getGithubCheckoutRepoUrl', () => {
  const ghAsks = () => runArgs().filter(([cmd]) => cmd === 'gh').length;

  it('asks gh once per checkout while its remotes stay, and again once they change', async () => {
    let remotes = 'remote.origin.url git@ghe.corp.example:acme/app.git\n';
    let repo = 'https://ghe.corp.example/acme/app';
    fake.answer = (cmd) => (cmd === 'git' ? remotes : `${repo}\n`);
    expect(await getGithubCheckoutRepoUrl('/remotes-change')).toBe(repo);
    expect(await getGithubCheckoutRepoUrl('/remotes-change')).toBe(repo);
    expect(ghAsks()).toBe(1);
    remotes = 'remote.origin.url git@ghe.corp.example:acme/other.git\n';
    repo = 'https://ghe.corp.example/acme/other';
    expect(await getGithubCheckoutRepoUrl('/remotes-change')).toBe(repo);
    expect(ghAsks()).toBe(2);
  });
});

describe('linkGithubBranch', () => {
  /** A checkout whose repository gh resolves to `repoUrl`, linking `feat/x` at abc123. */
  const linking = (repoUrl: string, ids: object) => {
    fake.answer = (cmd, args) => {
      const line = [cmd, ...args].join(' ');
      if (line.startsWith('git config')) return `remote.origin.url ${repoUrl}.git\n`;
      if (line.startsWith('gh repo view')) return `${repoUrl}\n`;
      if (line.startsWith('git rev-parse feat/x')) return 'abc123\n';
      return line.includes('createLinkedBranch') ? '{"data":{}}' : JSON.stringify({ data: ids });
    };
  };
  const gqlCalls = () => runArgs().filter(([cmd, sub]) => cmd === 'gh' && sub === 'api');
  const ids = { repository: { id: 'R1', issue: { id: 'I1' } } };

  it.each([
    ['github.com', 'https://github.com/o/r'],
    ['an Enterprise host', 'https://ghe.corp.example/o/r'],
  ])(
    "links the branch's commit to the issue on %s, and answers the issue's page there",
    async (_, repoUrl) => {
      linking(repoUrl, ids);
      const cwd = `/link-${repoUrl}`;
      expect(await linkGithubBranch(cwd, 7, 'feat/x')).toBe(`${repoUrl}/issues/7`);
      const host = new URL(repoUrl).hostname;
      const [lookup, mutation] = gqlCalls();
      for (const call of [lookup, mutation]) {
        expect(call!.slice(-2)).toEqual(['--hostname', host]);
      }
      expect(lookup).toEqual(expect.arrayContaining(['owner={owner}', 'repo={repo}', 'number=7']));
      expect(mutation).toEqual(
        expect.arrayContaining(['repoId=R1', 'issueId=I1', 'oid=abc123', 'branch=feat/x']),
      );
      expect(mutation!.join(' ')).toMatch(/createLinkedBranch/);
    },
  );

  it('refuses when gh names no repository, or GitHub no repository or issue', async () => {
    answering({});
    await expect(linkGithubBranch('/link-none', 7, 'feat/x')).rejects.toThrow(
      'gh names no repository for this checkout',
    );
    linking('https://github.com/o/r', {});
    await expect(linkGithubBranch('/link-empty', 7, 'feat/x')).rejects.toThrow(
      'Could not resolve repository or issue ID',
    );
  });
});

describe("gh api calls go to the checkout's host", () => {
  const onRepo = (repoUrl: string, answers: Record<string, Answer>) => {
    fake.answer = (cmd, args) => {
      const line = [cmd, ...args].join(' ');
      if (line.startsWith('git config')) return `remote.origin.url ${repoUrl}.git\n`;
      if (line.startsWith('gh repo view')) return `${repoUrl}\n`;
      const key = Object.keys(answers).find((k) => line.startsWith(k));
      return key === undefined ? '' : answers[key]!;
    };
  };
  const apiHosts = () =>
    runArgs()
      .filter(([cmd, sub]) => cmd === 'gh' && sub === 'api')
      .map((args) => args.slice(-2));

  it.each(['github.com', 'ghe.corp.example'])('names %s on each call', async (host) => {
    const cwd = `/api-${host}`;
    onRepo(`https://${host}/o/r`, {
      'gh api graphql': JSON.stringify({ data: {} }),
      'gh api -X POST': '{}',
      'gh pr checks 9': JSON.stringify([
        {
          name: 'build',
          state: 'FAILURE',
          bucket: 'fail',
          link: `https://${host}/o/r/actions/runs/1/job/42`,
        },
      ]),
      'gh api repos/{owner}/{repo}': '{}',
    });
    await ghGql(cwd, 'query { viewer { login } }', {});
    await ghRest(cwd, 'POST', 'repos/{owner}/{repo}/pulls/1/comments', { body: 'x' });
    await getGithubCommitAuthorUrl(cwd, 'abc');
    await getGithubFailedChecks(cwd, 9);
    expect(apiHosts()).toEqual(Array(5).fill(['--hostname', host]));
  });

  it("leaves the host to gh's default where gh names no repository", async () => {
    answering({ 'gh api graphql': JSON.stringify({ data: {} }) });
    await ghGql('/api-unknown', 'query { viewer { login } }', {});
    expect(runArgs().find(([, sub]) => sub === 'api')).not.toContain('--hostname');
  });
});
