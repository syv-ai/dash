import { describe, it, expect } from 'vitest';
import type { PrCheck } from '@shared/pr';
import timeline from '@main/services/forge/__tests__/fixtures/ado-build-timeline.json';
import { AdoRequestError, AdoUnauthorizedError } from '@main/services/forge';
import { adoBranchPrFrom, adoRowFacts, makeAdoProvider, type AdoDeps } from '../ado';

const repo = { organizationUrl: 'https://dev.azure.com/org', project: 'Proj', repository: 'repo' };
const ctx = {
  cwd: '/repo',
  projectId: 'p1',
  remote: null,
  ado: { ...repo, auth: { kind: 'pat' as const, pat: 'x' } },
};

/** A `git/pullrequests` entry, as the list answers it (documented shape). */
const listed = (over: Record<string, unknown> = {}) => ({
  pullRequestId: 7,
  title: 'Wire inputs',
  status: 'active',
  isDraft: false,
  sourceRefName: 'refs/heads/feature/x',
  targetRefName: 'refs/heads/main',
  createdBy: { displayName: 'Bo' },
  repository: { project: { id: 'proj-id' } },
  lastMergeSourceCommit: { commitId: 'head7' },
  lastMergeTargetCommit: { commitId: 'main7' },
  ...over,
});

function deps(answers: Record<string, unknown>, checks: PrCheck[] = []) {
  const asked: string[] = [];
  const fetched: string[] = [];
  const d: AdoDeps = {
    request: async (_c, path) => {
      asked.push(path);
      const key = Object.keys(answers).find((k) => path.includes(k));
      return key ? answers[key] : {};
    },
    getMyId: async () => 'me',
    ensureCommits: async () => {},
    filesAtCommit: async () => new Set(),
    showFile: async () => '',
    checks: async () => ({ checks, incomplete: false }),
    fetchBranch: async (_cwd, branch) => {
      fetched.push(branch);
    },
    fetchForkHead: async () => {},
    diffStat: async () => ({ additions: 12, deletions: 3 }),
    diffHunks: async () => '',
  };
  return { d, asked, fetched };
}

describe('adoBranchPrFrom', () => {
  it('maps a listed PR, its head and CI', () => {
    expect(adoBranchPrFrom(listed(), repo, 'failing')).toEqual({
      number: 7,
      title: 'Wire inputs',
      url: 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/7',
      state: 'open',
      provider: 'ado',
      headSha: 'head7',
      ci: 'failing',
    });
  });

  it('reads a draft as open, and drops CI once merged or abandoned', () => {
    expect(adoBranchPrFrom(listed({ isDraft: true }), repo).state).toBe('open');
    expect(adoBranchPrFrom(listed({ status: 'completed' }), repo, 'passing')).toMatchObject({
      state: 'merged',
      ci: null,
    });
    expect(adoBranchPrFrom(listed({ status: 'abandoned' }), repo).state).toBe('closed');
  });
});

describe('the ADO forge', () => {
  it("lists a branch's PRs in any state, with CI on the open ones only", async () => {
    const { d, asked } = deps(
      { pullrequests: { value: [listed(), listed({ pullRequestId: 3, status: 'completed' })] } },
      [{ name: 'Build', state: 'failing', url: null }],
    );
    const prs = await makeAdoProvider(d).prsFrom(ctx, 'feature/x');
    expect(asked[0]).toContain('searchCriteria.sourceRefName=refs%2Fheads%2Ffeature%2Fx');
    expect(asked[0]).toContain('searchCriteria.status=all');
    expect(prs.map((p) => [p.number, p.state, p.ci])).toEqual([
      [7, 'open', 'failing'],
      [3, 'merged', null],
    ]);
  });

  it("lists every PR from a branch when one's checks can't be read, that one's CI unknown", async () => {
    const { d } = deps({
      pullrequests: {
        value: [
          listed(),
          listed({ pullRequestId: 8 }),
          listed({ pullRequestId: 3, status: 'completed' }),
        ],
      },
    });
    d.checks = async (_ado, number) =>
      number === 8
        ? {
            checks: [],
            incomplete: true,
            reason: new AdoRequestError('HTTP 503', 503, 'application/json'),
          }
        : { checks: [{ name: 'Build', state: 'failing', url: null }], incomplete: false };
    const prs = await makeAdoProvider(d).prsFrom(ctx, 'feature/x');
    expect(prs.map((p) => [p.number, p.state, p.ci])).toEqual([
      [7, 'open', 'failing'],
      [8, 'open', 'unknown'],
      [3, 'merged', null],
    ]);
  });

  describe("when an open PR's checks are refused", () => {
    const refusing = (status: number, contentType = 'application/json') => {
      const { d } = deps({ pullrequests: { value: [listed()] } });
      d.checks = async () => ({
        checks: [],
        incomplete: true,
        reason: new AdoRequestError(`HTTP ${status}`, status, contentType),
      });
      return makeAdoProvider(d).prsFrom(ctx, 'feature/x');
    };

    it('fails the listing as UNAUTHORIZED on a refused PAT or the sign-in page', async () => {
      await expect(refusing(401)).rejects.toThrow(AdoUnauthorizedError);
      await expect(refusing(403, 'text/html; charset=utf-8')).rejects.toThrow(AdoUnauthorizedError);
    });

    it('lists the PR with its CI unknown on a JSON 403, a refusal of that one read', async () => {
      expect((await refusing(403))[0]?.ci).toBe('unknown');
    });
  });

  describe('with checks only partly readable', () => {
    const lint: PrCheck = { name: 'ci/lint', state: 'failing', url: 'https://ci' };
    const build: PrCheck = { name: 'Build', state: 'passing', url: null };
    /** A checks read with a part that fails with `status`, the other listing `read`. */
    const partly = (status = 500, read: PrCheck[] = [lint]) => {
      const { d } = deps({
        pullrequests: { value: [listed()] },
        '/iterations': {
          value: [
            { id: 1, sourceRefCommit: { commitId: 'h' }, commonRefCommit: { commitId: 'b' } },
          ],
        },
        // The fake answers a path with the first key it contains, so the PR's own
        // route goes after its sub-paths (`pullRequests/7/iterations`).
        'pullRequests/7': listed(),
      });
      d.checks = async () => ({
        checks: read,
        incomplete: true,
        reason: new AdoRequestError(`HTTP ${status}`, status, 'application/json'),
      });
      return makeAdoProvider(d);
    };

    it("lists what could be read in a PR's details, saying some couldn't be", async () => {
      expect(await partly().details(ctx, 7)).toMatchObject({
        checks: [lint],
        checksIncomplete: true,
      });
    });

    const withChecks = { numbers: [7], checks: true };

    it('rolls a PR read with its checks up from what was read: a failure read fails it', async () => {
      expect((await partly().list(ctx, withChecks))[0]?.ci).toBe('failing');
    });

    it('rolls a PR read with its checks up as unknown when what was read passes, or nothing was', async () => {
      expect((await partly(500, [build]).list(ctx, withChecks))[0]?.ci).toBe('unknown');
      expect((await partly(500, []).list(ctx, withChecks))[0]?.ci).toBe('unknown');
    });

    it("rolls its branch's listing up the same way", async () => {
      expect((await partly().prsFrom(ctx, 'feature/x'))[0]?.ci).toBe('failing');
      expect((await partly(500, [build]).prsFrom(ctx, 'feature/x'))[0]?.ci).toBe('unknown');
      expect((await partly(500, []).prsFrom(ctx, 'feature/x'))[0]?.ci).toBe('unknown');
    });

    it('fixes the failures that were read in Fix CI, saying some checks went unread', async () => {
      expect(await partly().failedChecks(ctx, 7)).toMatchObject({
        checks: [{ name: 'ci/lint', link: 'https://ci' }],
        incomplete: true,
      });
    });

    it('fails Fix CI with no failure read, as UNAUTHORIZED on a refused PAT', async () => {
      await expect(partly(500, [build]).failedChecks(ctx, 7)).rejects.toMatchObject({
        code: 'REMOTE',
      });
      await expect(partly(401, []).failedChecks(ctx, 7)).rejects.toThrow(AdoUnauthorizedError);
    });
  });

  it('lists PRs by number in any state, with their head, leaving out one ADO has not got', async () => {
    const { d } = deps(
      {
        'pullRequests/7': listed(),
        'pullRequests/3': listed({ pullRequestId: 3, status: 'completed' }),
      },
      [{ name: 'Build', state: 'passing', url: null }],
    );
    const request = d.request;
    d.request = async (c, path, opts) => {
      if (path.endsWith('pullRequests/99')) throw new AdoRequestError('HTTP 404', 404);
      return request(c, path, opts);
    };
    const prs = await makeAdoProvider(d).list(ctx, { numbers: [7, 3, 99], checks: true });
    expect(prs.map((p) => [p.number, p.state, p.ci, p.headSha])).toEqual([
      [7, 'open', 'passing', 'head7'],
      [3, 'merged', 'passing', 'head7'],
    ]);
  });

  it('says a refused PAT is UNAUTHORIZED on every listing, and any other refusal REMOTE', async () => {
    const failing = (status: number, contentType: string | null = 'application/json') => {
      const { d } = deps({});
      d.request = async () => {
        throw new AdoRequestError(`HTTP ${status}`, status, contentType);
      };
      return makeAdoProvider(d);
    };
    // ADO's sign-in page answers a bad token on some endpoints: a 203, or HTML on a 200.
    await expect(failing(203).prsFrom(ctx, 'feature/x')).rejects.toThrow(AdoUnauthorizedError);
    await expect(failing(200, 'text/html; charset=utf-8').list(ctx)).rejects.toThrow(
      AdoUnauthorizedError,
    );
    for (const status of [401, 403]) {
      const forge = failing(status);
      for (const read of [
        forge.prsFrom(ctx, 'feature/x'),
        forge.list(ctx, { numbers: [7] }),
        forge.list(ctx),
        forge.listOpen(ctx),
      ]) {
        await expect(read).rejects.toThrow(AdoUnauthorizedError);
      }
    }
    // A 5xx is ADO's answer, not a bug: answered as REMOTE, which the PR views
    // read as failed, not as reconnect.
    await expect(failing(503).prsFrom(ctx, 'feature/x')).rejects.toMatchObject({
      name: 'IpcError',
      code: 'REMOTE',
      message: 'HTTP 503',
    });
    await expect(failing(503).list(ctx)).rejects.not.toThrow(AdoUnauthorizedError);
  });

  it('answers Azure DevOps out of reach as REMOTE, not as an exception', async () => {
    const { d } = deps({});
    d.request = async () => {
      throw new AdoRequestError("Couldn't reach Azure DevOps", undefined, null);
    };
    await expect(makeAdoProvider(d).list(ctx)).rejects.toMatchObject({
      code: 'REMOTE',
      message: "Couldn't reach Azure DevOps",
    });
  });

  it('says a refused Azure CLI token is AZ_SIGNED_OUT: az login, or a token, fixes it', async () => {
    const { d } = deps({});
    d.request = async () => {
      throw new AdoRequestError('refused', 401, 'application/json', 'az');
    };
    await expect(makeAdoProvider(d).list(ctx)).rejects.toMatchObject({
      code: 'AZ_SIGNED_OUT',
      message: 'refused',
    });
  });

  it('leaves a 403 to an Azure CLI token as a failure: signing in again would not fix it', async () => {
    const { d } = deps({});
    d.request = async () => {
      throw new AdoRequestError('no access', 403, 'application/json', 'az');
    };
    await expect(makeAdoProvider(d).list(ctx)).rejects.toMatchObject({
      code: 'REMOTE',
      message: 'no access',
    });
  });

  it('lists the open PRs to start a task on', async () => {
    const { d, asked } = deps({ pullrequests: { value: [listed()] } });
    const prs = await makeAdoProvider(d).listOpen(ctx);
    expect(asked[0]).toContain('searchCriteria.status=active');
    expect(prs[0]).toMatchObject({ number: 7, headRefName: 'feature/x', baseRefName: 'main' });
  });

  it("fetches a PR's source branch for a task", async () => {
    const { d, fetched } = deps({});
    expect(await makeAdoProvider(d).prepareBranch(ctx, { number: 7, headRefName: 'f/x' })).toBe(
      'f/x',
    );
    expect(fetched).toEqual(['f/x']);
  });

  it('matches no commit author to a profile', async () => {
    expect(await makeAdoProvider(deps({}).d).commitAuthorUrl('/repo', 'abc')).toBeNull();
  });

  it('reports a failed build with its failed tasks, errors and the failing log', async () => {
    const build = 'Proj/_apis/build/builds/42';
    const { d, asked } = deps(
      {
        [`${build}/logs/5`]: '2026-11-27T10:00:01.3000000Z ##[error]Bash exited with code 1.',
        [`${build}/logs`]: { value: [{ id: 5, lineCount: 900 }] },
        [`${build}/timeline`]: timeline,
        [build]: { result: 'failed', definition: { name: 'CI' } },
      },
      [
        {
          name: 'Build CI',
          state: 'failing',
          url: 'https://dev.azure.com/org/Proj/_build/results?buildId=42',
        },
        { name: 'sonar/quality', state: 'failing', url: 'https://sonar/x' },
        { name: 'Lint', state: 'passing', url: null },
      ],
    );
    const { checks, incomplete } = await makeAdoProvider(d).failedChecks(ctx, 7);
    expect(asked).toContain(`${build}/logs/5?startLine=501`);
    expect(incomplete).toBe(false);
    expect(checks).toEqual([
      {
        name: 'Build CI',
        state: 'failed',
        workflow: 'CI',
        link: 'https://dev.azure.com/org/Proj/_build/results?buildId=42',
        description: '',
        failedSteps: ['Linux / Lint', 'Linux / npm test'],
        annotations: [
          'error src/a.test.ts:12: Expected 2 to be 3',
          "error Bash exited with code '1'.",
        ],
        log: '##[error]Bash exited with code 1.',
        notice: undefined,
      },
      {
        name: 'sonar/quality',
        state: 'failed',
        workflow: '',
        link: 'https://sonar/x',
        description: '',
        notice: 'Not an Azure Pipelines build; see the link.',
      },
    ]);
  });

  it("says so when a failing build's timeline can't be read", async () => {
    const { d } = deps({}, [
      {
        name: 'Build',
        state: 'failing',
        url: 'https://dev.azure.com/org/Proj/_build/results?buildId=9',
      },
    ]);
    d.request = async (_c, path) => {
      if (path.endsWith('/timeline')) throw new Error('gone');
      return {};
    };
    const [check] = (await makeAdoProvider(d).failedChecks(ctx, 7)).checks;
    expect(check?.notice).toMatch(/timeline could not be fetched/);
  });

  it("fills a listing's rows with threads, activity and line counts, a minute at a time", async () => {
    const threads = {
      value: [
        {
          id: 1,
          status: 'active',
          lastUpdatedDate: '2026-11-25T09:00:00Z',
          comments: [{ id: 1, content: 'Hm', commentType: 'text' }],
        },
        { id: 2, status: 'fixed', comments: [{ id: 1, content: 'Ok', commentType: 'text' }] },
        {
          id: 3,
          properties: { CodeReviewThreadType: { $value: 'RefUpdate' } },
          lastUpdatedDate: '2026-11-26T09:00:00Z',
          comments: [{ id: 1, commentType: 'system' }],
        },
      ],
    };
    const { d, asked } = deps(
      {
        '/threads': threads,
        'wit/workitems?ids=42': { value: [{ id: 42, fields: { 'System.Title': 'Wire it' } }] },
        '/workitems': { value: [{ id: '42', url: 'x' }] },
        pullrequests: { value: [listed({ creationDate: '2026-11-20T09:00:00Z' })] },
      },
      [{ name: 'Build', state: 'pending', url: null }],
    );
    const forge = makeAdoProvider(d);
    const [row] = await forge.list(ctx, { head: 'feature/x' });
    expect(row).toMatchObject({
      number: 7,
      updatedAt: '2026-11-26T09:00:00Z',
      threads: { open: 1, total: 2 },
      issues: [
        { number: 42, title: 'Wire it', url: 'https://dev.azure.com/org/Proj/_workitems/edit/42' },
      ],
      additions: 12,
      deletions: 3,
    });
    await forge.list(ctx, { head: 'feature/x' });
    expect(asked.filter((p) => p.endsWith('/threads'))).toHaveLength(1);
  });

  /** A forge whose PR 7 has a running check, counting its checks reads and its rows' reads. */
  const counting = () => {
    const { d, asked } = deps({ pullrequests: { value: [listed()] }, 'pullRequests/7': listed() }, [
      { name: 'Build', state: 'pending', url: null },
    ]);
    const read: number[] = [];
    const checks = d.checks;
    d.checks = async (ado, number, projectId) => {
      read.push(number);
      return checks(ado, number, projectId);
    };
    const rowReads = () => asked.filter((p) => p.endsWith('/threads')).length;
    return { forge: makeAdoProvider(d), read, rowReads };
  };

  it('reads checks only for a listing that asks for them', async () => {
    const { forge, read } = counting();
    for (const filter of [undefined, { head: 'feature/x' }, { base: 'main' }, { numbers: [7] }]) {
      expect((await forge.list(ctx, filter))[0]?.ci).toBeNull();
    }
    expect(read).toEqual([]);
    expect((await forge.list(ctx, { numbers: [7], checks: true }))[0]?.ci).toBe('pending');
    expect(read).toEqual([7]);
  });

  it('answers a listing from a row read with its checks within the minute', async () => {
    const { forge, read, rowReads } = counting();
    await forge.list(ctx, { numbers: [7], checks: true });
    await forge.list(ctx);
    expect(rowReads()).toBe(1);
    expect(read).toEqual([7]);
  });

  it('fills only the newest rows of a long listing', async () => {
    const many = Array.from({ length: 14 }, (_, i) => listed({ pullRequestId: i + 1 }));
    const { d, asked } = deps({ pullrequests: { value: many } });
    const rows = await makeAdoProvider(d).list(ctx, { base: 'main' });
    expect(asked.filter((p) => p.endsWith('/threads'))).toHaveLength(10);
    expect(rows.find((r) => r.number === 14)?.threads).not.toBeNull();
    expect(rows.find((r) => r.number === 1)).toMatchObject({
      threads: null,
      ci: null,
      issues: null,
      additions: null,
    });
  });

  it('says where you stand on every row: the author, or asked and not yet voted', async () => {
    const mine = listed({ pullRequestId: 3, createdBy: { displayName: 'Me', id: 'me' } });
    const asked = listed({ pullRequestId: 4, reviewers: [{ id: 'me', vote: 0 }, { id: 'g' }] });
    const voted = listed({ pullRequestId: 5, reviewers: [{ id: 'me', vote: 10 }] });
    const { d } = deps({ pullrequests: { value: [mine, asked, voted] } });
    const rows = await makeAdoProvider(d).list(ctx);
    expect(rows.map((r) => [r.number, r.viewer])).toEqual([
      [3, { isAuthor: true, isAssignee: false, isRequestedReviewer: false }],
      [4, { isAuthor: false, isAssignee: false, isRequestedReviewer: true }],
      [5, { isAuthor: false, isAssignee: false, isRequestedReviewer: false }],
    ]);
  });

  it("lists without where you stand when ADO won't say who you are", async () => {
    const { d } = deps({ pullrequests: { value: [listed()] } });
    d.getMyId = async () => {
      throw new Error('401');
    };
    const [row] = await makeAdoProvider(d).list(ctx);
    expect(row?.viewer).toBeNull();
  });

  it("leaves a row's work items null when ADO won't say", async () => {
    const { d } = deps({ pullrequests: { value: [listed()] } });
    const request = d.request;
    d.request = async (c, path, o) => {
      if (path.endsWith('/workitems')) throw new Error('403');
      return request(c, path, o);
    };
    const [row] = await makeAdoProvider(d).list(ctx);
    expect(row?.issues).toBeNull();
  });
});

describe('adoRowFacts', () => {
  it("counts people's threads, not ADO's own, and dates the PR by its newest activity", () => {
    expect(adoRowFacts({ creationDate: '2026-11-01T00:00:00Z' }, { value: [] })).toEqual({
      updatedAt: '2026-11-01T00:00:00Z',
      threads: { open: 0, total: 0 },
    });
  });
});
