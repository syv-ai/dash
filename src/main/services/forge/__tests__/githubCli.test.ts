import { EventEmitter } from 'node:events';
import { isExpected } from '@shared/caught';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ghRefusal } from '../forgeErrors';
import {
  checkGithubAvailableAfresh,
  fetchGithubPullRequestBranch,
  getGithubFailedChecks,
  getGithubIssue,
  getGithubPullRequestsFrom,
  getGithubCliStatus,
  getGithubCheckoutRepoUrl,
  getGithubCommitAuthorUrl,
  getGithubPullRequestHead,
  ghGql,
  ghRest,
  GithubLinkUnsureError,
  GithubNoPushError,
  linkGithubBranch,
  listGithubPullRequests,
  postGithubBranchComment,
  readGithubCheckoutRepoUrl,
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
  /** Origin's URL in every checkout. */
  origin: null as string | null,
}));

vi.mock('@main/services/git', async (actual) => ({
  ...(await actual<typeof import('@main/services/git')>()),
  getOriginUrl: async () => fake.origin,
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
  fake.origin = null;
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

  it("answers null when gh fails, the read itself gh's failure, and asks again next time", async () => {
    const offline = new Error('error connecting to api.github.com');
    fake.answer = (cmd) => (cmd === 'git' ? '' : offline);
    expect(await getGithubCheckoutRepoUrl('/offline')).toBeNull();
    await expect(readGithubCheckoutRepoUrl('/offline')).rejects.toBe(offline);
    fake.answer = (cmd) => (cmd === 'git' ? '' : 'https://github.com/o/r\n');
    expect(await readGithubCheckoutRepoUrl('/offline')).toBe('https://github.com/o/r');
  });
});

describe('linkGithubBranch', () => {
  const MADE = { createLinkedBranch: { linkedBranch: { id: 'L1' } } };
  /** A checkout whose repository gh resolves to `repoUrl`, linking `feat/x` at abc123. */
  const linking = (repoUrl: string, ids: object, made: object = MADE) => {
    fake.answer = (cmd, args) => {
      const line = [cmd, ...args].join(' ');
      if (line.startsWith('git config')) return `remote.origin.url ${repoUrl}.git\n`;
      if (line.startsWith('gh repo view')) return `${repoUrl}\n`;
      if (line.startsWith('git rev-parse feat/x')) return 'abc123\n';
      return line.includes('createLinkedBranch')
        ? JSON.stringify({ data: made })
        : JSON.stringify({ data: ids });
    };
  };
  /** gh ended at its timeout. */
  const ENDED = Object.assign(new Error('Command failed'), { killed: true });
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

  it("fails as gh did when it can't say which repository the checkout is of", async () => {
    const offline = new Error('error connecting to api.github.com');
    fake.answer = (cmd) => (cmd === 'git' ? '' : offline);
    await expect(linkGithubBranch('/link-offline', 7, 'feat/x')).rejects.toBe(offline);
  });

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

  it.each(['READ', 'TRIAGE'])('asks for no link where the person can only %s', async (right) => {
    linking('https://github.com/o/r', {
      repository: { ...ids.repository, viewerPermission: right },
    });
    await expect(linkGithubBranch('/link-read', 7, 'feat/x')).rejects.toThrow(GithubNoPushError);
    expect(gqlCalls()).toHaveLength(1);
  });

  it('says the link may have been made when gh is ended while asking for it', async () => {
    linking('https://github.com/o/r', ids);
    const { answer } = fake;
    fake.answer = (cmd, args) =>
      args.join(' ').includes('createLinkedBranch') ? ENDED : answer(cmd, args);
    await expect(linkGithubBranch('/link-slow', 7, 'feat/x')).rejects.toThrow(
      GithubLinkUnsureError,
    );
  });

  it.each(['gh repo view', 'gh api'])(
    'promises no retry when `%s` is ended before asking for the link',
    async (slow) => {
      linking('https://github.com/o/r', ids);
      const { answer } = fake;
      fake.answer = (cmd, args) =>
        [cmd, ...args].join(' ').startsWith(slow) ? ENDED : answer(cmd, args);
      await expect(linkGithubBranch(`/link-slow-${slow}`, 7, 'feat/x')).rejects.toThrow(
        /^GitHub didn't answer in time$/,
      );
    },
  );

  it('fails when GitHub answers without a link', async () => {
    linking('https://github.com/o/r', ids, { createLinkedBranch: { linkedBranch: null } });
    await expect(linkGithubBranch('/link-null', 7, 'feat/x')).rejects.toThrow(
      'GitHub made no link and gave no reason',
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

  describe("when the repository's lookup fails", () => {
    const calls = [
      () => ghGql('/api-failed', 'query { viewer { login } }', {}),
      () => ghRest('/api-failed', 'POST', 'repos/{owner}/{repo}/pulls/1/comments', { body: 'x' }),
      () => getGithubCommitAuthorUrl('/api-failed', 'abc'),
    ];
    const failing = (failure: object) => {
      fake.answer = (_, args) =>
        args[0] === 'repo'
          ? Object.assign(new Error('Command failed: gh repo view'), failure)
          : '{}';
    };
    const refused = { code: 1, stderr: 'GraphQL: API rate limit exceeded\n' };

    it.each([
      ['https://ghe.corp.example/o/r.git', 'ghe.corp.example'],
      ['git@github.com:o/r.git', 'github.com'],
    ])("goes to origin's host where its URL names one (%s)", async (origin, host) => {
      fake.origin = origin;
      failing(refused);
      for (const call of calls) await call();
      expect(apiHosts()).toEqual(Array(3).fill(['--hostname', host]));
    });

    it('fails as the lookup did where origin may be an SSH alias, asking no other host', async () => {
      fake.origin = 'git@ghe-work:o/r.git';
      failing(refused);
      for (const call of calls)
        await expect(call()).rejects.toThrow(/^GraphQL: API rate limit exceeded$/);
      // Nothing was posted, so not the `killed` of a post that may have landed.
      failing({ code: null, killed: true, stderr: '' });
      for (const call of calls) {
        const err = await call().catch((e: unknown) => e);
        expect(err).toMatchObject({ message: expect.stringMatching(/respond in time/) });
        expect(err).not.toHaveProperty('killed');
      }
      expect(apiHosts()).toEqual([]);
    });
  });
});

// Each `stderr` and `stdout` is what gh 2.106 printed for such a call.
describe('a call gh or GitHub refuses', () => {
  const exited = (stderr: string, stdout = '') =>
    Object.assign(new Error('Command failed: gh …'), { code: 1, stderr, stdout });
  const query = (cwd = '/repo') => ghGql(cwd, '{ nope }', {});
  const refusalOf = async (call: () => Promise<unknown>, how: Error, repo = 'github.com') => {
    answering({ 'gh repo view': `https://${repo}/o/r`, gh: how });
    return ghRefusal(await call().then(null, (err: unknown) => err));
  };
  const unknownField = JSON.stringify({
    errors: [
      {
        path: ['query', 'nope'],
        extensions: { code: 'undefinedField', typeName: 'Query', fieldName: 'nope' },
        locations: [{ line: 1, column: 3 }],
        message: "Field 'nope' doesn't exist on type 'Query'",
      },
    ],
  });

  it.each([
    [
      'a field gh has not',
      () => getGithubIssue('/repo', 7),
      exited('Unknown JSON field: "nope"\nAvailable fields:\n  assignees\n'),
      'Unknown JSON field: "nope"',
    ],
    [
      'a flag gh has not',
      () => searchGithubIssues('/repo', ''),
      exited('unknown flag: --limt\n\nUsage:  gh issue list [flags]\n'),
      'unknown flag: --limt',
    ],
    [
      'a flag gh has not, as gh prints it to an agent',
      () => searchGithubIssues('/repo', ''),
      exited('unknown flag: --limt\n\nList issues.\n\nUSAGE\n  gh issue list [flags]\n'),
      'unknown flag: --limt',
    ],
    [
      'more arguments than a command takes',
      () => getGithubIssue('/repo', 7),
      exited('accepts 1 arg(s), received 2\n'),
      'accepts 1 arg(s), received 2',
    ],
    [
      'a query with a field GitHub has not',
      () => query(),
      exited("gh: Field 'nope' doesn't exist on type 'Query'\n", unknownField),
      "gh: Field 'nope' doesn't exist on type 'Query'",
    ],
  ])('is a fault for %s, told in the same words', async (_what, call, how, said) => {
    const refusal = await refusalOf(call, how);
    expect(refusal).toMatchObject({ code: 'REMOTE', message: said });
    expect(isExpected(refusal)).toBe(false);
  });

  it.each([
    [
      'an issue that is not there',
      exited(
        'gh: Could not resolve to an Issue with the number of 9.\n',
        '{"data":{"repository":{"issue":null}},"errors":[{"type":"NOT_FOUND","path":["repository","issue"],"locations":[{"line":1,"column":57}],"message":"Could not resolve to an Issue with the number of 9."}]}',
      ),
    ],
    [
      'a spent quota',
      exited(
        'gh: API rate limit exceeded\n',
        '{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}',
      ),
    ],
    ['a host out of reach', exited('error connecting to api.github.com\n')],
  ])('is an answer for %s', async (_what, how) => {
    expect(isExpected(await refusalOf(() => query(), how))).toBe(true);
  });

  it("is an answer for a field an owner's own server is too old for", async () => {
    const how = exited("gh: Field 'nope' doesn't exist on type 'Query'\n", unknownField);
    expect(isExpected(await refusalOf(() => query('/ghe'), how, 'ghe.corp.example'))).toBe(true);
  });
});
