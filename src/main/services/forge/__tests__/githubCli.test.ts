import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GithubService } from '../GithubService';

/** How the fake `gh` ends: an exit (code, signal), a spawn error's code, or spawn throwing. */
type End = { exit: number | null; signal?: string } | { error: string } | { throws: true };

/** What the fake `execFile` answers a run: its stdout, or a failure. */
type Answer = string | Error;

const fake = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: string[]; stdio: unknown }[],
  end: { exit: 0 } as End,
  runs: [] as { cmd: string; args: string[]; cwd?: string }[],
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
      opts: { cwd?: string },
    ) => {
      fake.runs.push({ cmd, args, cwd: opts.cwd });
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
  return GithubService.cliStatus(host);
};

beforeAll(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  fake.calls = [];
  fake.runs = [];
  fake.answer = () => '';
  expire();
});

describe('GithubService.cliStatus', () => {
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
    const [a, b] = await Promise.all([GithubService.cliStatus(), GithubService.cliStatus()]);
    expect(await GithubService.cliStatus()).toBe('signed-out');
    expect([a, b]).toEqual(['signed-out', 'signed-out']);
    await GithubService.cliStatus('ghe.corp.example');
    expect(fake.calls).toHaveLength(2);
  });

  it('checks again once its answer is older than the PR poll', async () => {
    fake.end = { exit: 1 };
    await GithubService.cliStatus();
    vi.setSystemTime(Date.now() + 29_000);
    await GithubService.cliStatus();
    expect(fake.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2_000);
    await GithubService.cliStatus();
    expect(fake.calls).toHaveLength(2);
  });
});

describe('GithubService.checkAvailableAfresh', () => {
  it("answers afresh, the TTL notwithstanding, and every host's check with it", async () => {
    fake.end = { exit: 1 };
    expect(await GithubService.cliStatus()).toBe('signed-out');
    expect(await GithubService.cliStatus('ghe.corp.example')).toBe('signed-out');
    // Signed in in a terminal, a moment later.
    fake.end = { exit: 0 };
    expect(await GithubService.checkAvailableAfresh()).toBe(true);
    expect(await GithubService.cliStatus('ghe.corp.example')).toBe('signed-in');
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

describe('GithubService issues', () => {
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
    expect(await GithubService.searchIssues('/repo', 'crash')).toEqual([mapped]);
    await GithubService.searchIssues('/repo', '  ');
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
  });

  it('reads one issue by its number', async () => {
    answering({ 'gh issue view 7': JSON.stringify(raw) });
    expect(await GithubService.getIssue('/repo', 7)).toEqual(mapped);
  });

  it('comments the branch on an issue, saying whether Dash made it', async () => {
    await GithubService.postBranchComment('/repo', 7, 'feat/x');
    await GithubService.postBranchComment('/repo', 7, 'feat/x', false);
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

describe('GithubService pull requests', () => {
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
    const prs = await GithubService.getPullRequestsFrom('/repo', 'feat/x');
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
    expect(await GithubService.listPullRequests('/repo')).toMatchObject([{ number: 4 }]);
  });

  it("reads a PR's head branch and whether it is a fork's, and refuses one with none", async () => {
    answering({
      'gh pr view 3': JSON.stringify({ headRefName: 'feat/x', isCrossRepository: true }),
      'gh pr view 4': JSON.stringify({}),
    });
    expect(await GithubService.pullRequestHead('/repo', 3)).toEqual({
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
    await expect(GithubService.pullRequestHead('/repo', 4)).rejects.toThrow(
      'gh names no head branch for PR #4',
    );
  });

  it("reads a commit author's profile, null when GitHub matched none", async () => {
    answering({ 'gh api repos/{owner}/{repo}/commits/abc': 'https://github.com/ada\n' });
    expect(await GithubService.commitAuthorUrl('/repo', 'abc')).toBe('https://github.com/ada');
    answering({});
    expect(await GithubService.commitAuthorUrl('/repo', 'abc')).toBeNull();
  });

  it("fetches a same-repo PR's branch from origin and a fork's from its pull ref", async () => {
    const run = vi.fn(async (_cwd: string, _args: string[], _timeout: number) => '');
    await GithubService.fetchPullRequestBranch(
      '/repo',
      { number: 5, headRefName: 'feat/x', fromFork: false },
      run,
    );
    await GithubService.fetchPullRequestBranch(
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

describe('GithubService.getFailedChecks', () => {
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
    const checks = await GithubService.getFailedChecks('/repo', 9);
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

describe('GithubService.linkBranch', () => {
  it("links the branch's commit to the issue through the repo's and issue's ids", async () => {
    answering({
      'gh repo view': 'o/r\n',
      'gh api graphql -F owner=o': JSON.stringify({
        data: { repository: { id: 'R1', issue: { id: 'I1' } } },
      }),
      'git rev-parse feat/x': 'abc123\n',
    });
    expect(await GithubService.linkBranch('/repo', 7, 'feat/x')).toBe(
      'https://github.com/o/r/issues/7',
    );
    const mutation = runArgs().at(-1)!;
    expect(mutation.slice(0, 11)).toEqual([
      'gh',
      'api',
      'graphql',
      '-F',
      'repoId=R1',
      '-F',
      'issueId=I1',
      '-F',
      'oid=abc123',
      '-F',
      'branch=feat/x',
    ]);
    expect(mutation.at(-1)).toMatch(/createLinkedBranch/);
  });

  it('refuses when GitHub names no repository or issue', async () => {
    answering({ 'gh repo view': 'o/r\n', 'gh api graphql': JSON.stringify({ data: {} }) });
    await expect(GithubService.linkBranch('/repo', 7, 'feat/x')).rejects.toThrow(
      'Could not resolve repository or issue ID',
    );
  });
});
