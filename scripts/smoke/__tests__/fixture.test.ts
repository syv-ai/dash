import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  AZ_SIGNED_IN_FLAG,
  AZ_STUB,
  claudeStub,
  FAKE_ADO_TOKEN,
  fixtureEnv,
  GH_SIGNED_IN_FLAG,
  GH_STUB,
  STUB_JOBS_DIR,
  STUB_SECOND_LOGIN,
} from '../../instance/fixture.mjs';
import { fixturePlan } from '../fixture.mjs';
import { FAKE_ADO_PR, FAKE_ADO_TENANT, startFakeAdo } from '../fakeAdo.mjs';
import { azToken, forgetAzAnswers } from '@main/services/forge/azCli';
import { orgTenant } from '@main/services/forge/adoTenant';
import {
  adoPrListQuery,
  adoRequest,
  checkGithubAvailableAfresh,
  mapAdoPrList,
} from '@main/services/forge';
import { githubBranchPrsFrom } from '@main/services/forge/githubPr';
import {
  activityFromSupervisor,
  buildDispatchArgs,
  parseAgentsJson,
} from '@main/services/session/supervisorSession';
import { checkAgentsJson, checkDispatchOutput, readSignIn } from '@main/claudeContract/cliSchemas';
import { parseDispatchOutput } from '@main/claudeContract/supervisorOutput';
import { compareClaudeVersions, parseClaudeVersion } from '@main/claudeContract/claudeVersions';
import { MIN_CLAUDE_VERSION } from '@main/services/claude/claudeCli';
import { ORCHESTRATOR_FOLDER_NAME } from '@shared/orchestrator';

const plan = fixturePlan('/fx');

describe('fixtureEnv', () => {
  const callers = {
    PATH: '/usr/bin',
    HOME: '/Users/me',
    DASH_CALLER: 'agent',
    DASH_TOKEN: 'secret',
    DASH_TASK_ID: 'task-1',
    DASH_CONTROL_DIR: '/Users/me/Library/Application Support/Dash/control',
    DASH_USER_DATA_DIR: '/Users/me/Library/Application Support/Dash',
    CLAUDE_CODE_PLUGIN_CACHE_DIR: '/Users/me/.claude/plugins',
    CLAUDE_CODE_PROJECT_DIR_NAME: 'my-project',
    CLAUDE_CONFIG_DIR: '/Users/me/.claude',
    ELECTRON_RUN_AS_NODE: '1',
  };

  it("keeps the instance off your own Dash, data, Claude config, gh and az logins, Azure DevOps and apps, with the caller's env otherwise", () => {
    expect(fixtureEnv(plan, 'http://localhost:5555', 'http://127.0.0.1:4100', callers)).toEqual({
      PATH: `${join('/fx', 'cli-stubs')}${delimiter}/usr/bin`,
      DASH_SKIP_SHELL_ENV: '1',
      DASH_ADO_ORIGIN: 'http://127.0.0.1:4100',
      HOME: '/Users/me',
      DASH_USER_DATA_DIR: join('/fx', 'userdata'),
      DASH_CLAUDE_BIN: join('/fx', 'claude-stub.sh'),
      DASH_DEV_URL: 'http://localhost:5555',
      DASH_LINKS_DRY_RUN: '1',
      CLAUDE_CONFIG_DIR: join('/fx', 'claude-config'),
    });
  });
});

describe('fixturePlan', () => {
  it('seeds the orchestrator in the folder Dash gives it', () => {
    expect(plan.orchestrator.path).toBe(join(plan.userData, ORCHESTRATOR_FOLDER_NAME));
  });
});

describe.skipIf(windowsLacks('shell scripts it can start by path'))('claudeStub', () => {
  let dir: string;
  let stub: string;
  const run = (...args: string[]) => execFileSync(stub, args, { encoding: 'utf8' });
  // The stub answers for the fixture's own account where no config folder is named.
  beforeAll(() => void vi.stubEnv('CLAUDE_CONFIG_DIR', undefined));
  afterAll(() => void vi.unstubAllEnvs());

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'stub-'));
    stub = join(dir, 'claude');
    writeFileSync(stub, claudeStub(fixturePlan("/it's here")));
    chmodSync(stub, 0o755);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reports a Claude Code version Dash supports', () => {
    const version = parseClaudeVersion(run('--version'));
    const min = parseClaudeVersion(MIN_CLAUDE_VERSION);
    expect(version && min && compareClaudeVersions(version, min)).toBeGreaterThanOrEqual(0);
  });

  it("lists each task's job, the orchestrator's last, as Dash parses `agents --json`", () => {
    const { tasks, orchestrator } = fixturePlan("/it's here");
    expect(parseAgentsJson(run('agents', '--json'))).toMatchObject(
      [...tasks, orchestrator].map((t) => ({
        id: t.jobId,
        sessionId: t.sessionId,
        cwd: t.path,
        kind: 'background',
      })),
    );
  });

  it('exits 0 for what it does not answer', () => {
    expect(run('stop', 'smokejob1')).toBe('');
  });

  it('lists its jobs in the shape Claude Code does', () => {
    expect(checkAgentsJson(run('agents', '--json'))).toEqual([]);
  });

  it('is another account in another config folder: signed in, trusted and with jobs only there', () => {
    const home = join(dir, "it's another");
    const project = realpathSync(mkdtempSync(join(dir, 'project-')));
    const inHome = (args: string[], input = '') =>
      execFileSync(stub, args, {
        cwd: project,
        input,
        encoding: 'utf8',
        env: { ...process.env, CLAUDE_CONFIG_DIR: home },
        stdio: 'pipe',
      });
    const dispatchArgs = buildDispatchArgs({ name: 'there', prompt: 'go' });
    expect(() => inHome(['auth', 'status'])).toThrow();
    inHome(['auth', 'login'], 'code\n');
    expect(readSignIn(inHome(['auth', 'status'])).signIn).toEqual({
      signedIn: true,
      email: STUB_SECOND_LOGIN,
    });

    expect(() => inHome(dispatchArgs)).toThrow(/Workspace not trusted\. Run `claude` in .* once/);
    writeFileSync(join(home, 'stub-trusted'), `${project}\n`);
    const jobId = parseDispatchOutput(inHome(dispatchArgs));
    expect(parseAgentsJson(inHome(['agents', '--json'])).map((r) => r.id)).toEqual([jobId]);
    expect(parseAgentsJson(run('agents', '--json')).map((r) => r.id)).not.toContain(jobId);
  });

  describe('a dispatch', () => {
    let cwd: string;
    const name = 'Fix "the" \\ bug\there';
    const dispatch = () =>
      execFileSync(stub, buildDispatchArgs({ name, prompt: 'go' }), { cwd, encoding: 'utf8' });

    beforeAll(() => {
      cwd = realpathSync(mkdtempSync(join(tmpdir(), "task's-")));
    });
    afterAll(() => rmSync(cwd, { recursive: true, force: true }));

    it('prints a job id Dash reads, lists the job beside the seeded ones, running, until it is removed', () => {
      const output = dispatch();
      expect(checkDispatchOutput(output)).toEqual([]);
      const jobId = parseDispatchOutput(output);
      expect(jobId).toMatch(/^[0-9a-f]{8}$/);

      const listing = run('agents', '--json', '--all');
      expect(checkAgentsJson(listing)).toEqual([]);
      const rows = parseAgentsJson(listing);
      const { tasks } = fixturePlan("/it's here");
      // The plan's tasks, the orchestrator's job and the one just dispatched.
      expect(rows).toHaveLength(tasks.length + 2);
      const row = rows.find((r) => r.id === jobId);
      expect(row).toMatchObject({ name: 'Fix "the" \\ bughere', cwd, kind: 'background' });
      expect(row?.sessionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(activityFromSupervisor(row).state).toBe('idle');

      run('rm', jobId!);
      expect(parseAgentsJson(run('agents', '--json')).some((r) => r.id === jobId)).toBe(false);
    });

    it('gives each dispatch its own job', () => {
      const first = parseDispatchOutput(dispatch());
      const second = parseDispatchOutput(dispatch());
      expect(first).not.toBe(second);
      const ids = parseAgentsJson(run('agents', '--json')).map((r) => r.id);
      expect(ids).toEqual(expect.arrayContaining([first, second]));
      run('rm', first!);
      run('rm', second!);
    });

    it('removes nothing for an id that is not one of its jobs', () => {
      const jobId = parseDispatchOutput(dispatch())!;
      run('rm', `../${STUB_JOBS_DIR}/${jobId}`);
      run('rm', 'smokejob1');
      const ids = parseAgentsJson(run('agents', '--json')).map((r) => r.id);
      expect(ids).toEqual(expect.arrayContaining([jobId, 'smokejob1']));
      run('rm', jobId);
    });
  });
});

describe.skipIf(windowsLacks('shell scripts it can start by path'))('the gh stub', () => {
  let dir: string;
  const path = process.env.PATH;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'gh-stub-'));
    writeFileSync(join(dir, 'gh'), GH_STUB);
    chmodSync(join(dir, 'gh'), 0o755);
    process.env.PATH = `${dir}${delimiter}${path}`;
  });
  afterAll(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads as signed out to the check Dash makes, and signed in once flagged, with PR #7', async () => {
    expect(await checkGithubAvailableAfresh()).toBe(false);
    writeFileSync(join(dir, GH_SIGNED_IN_FLAG), '');
    expect(await checkGithubAvailableAfresh()).toBe(true);
    const listed = execFileSync(join(dir, 'gh'), ['pr', 'list', '--json', 'x'], {
      encoding: 'utf8',
    });
    expect(githubBranchPrsFrom(JSON.parse(listed))).toMatchObject([{ number: 7, state: 'open' }]);
  });
});

describe.skipIf(windowsLacks('shell scripts it can start by path'))(
  'the az stub and the stand-in Azure DevOps',
  () => {
    let dir: string;
    let ado: Awaited<ReturnType<typeof startFakeAdo>>;
    const path = process.env.PATH;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'az-stub-'));
      writeFileSync(join(dir, 'az'), AZ_STUB);
      chmodSync(join(dir, 'az'), 0o755);
      process.env.PATH = `${dir}${delimiter}${path}`;
      ado = await startFakeAdo({ checkout: dir });
    });
    afterAll(async () => {
      process.env.PATH = path;
      rmSync(dir, { recursive: true, force: true });
      await ado.close();
    });

    it('reads as signed out to Dash, and signed in once flagged, with the token the stand-in takes', async () => {
      forgetAzAnswers();
      expect(await azToken(FAKE_ADO_TENANT)).toEqual({ status: 'signed-out' });
      writeFileSync(join(dir, AZ_SIGNED_IN_FLAG), '');
      forgetAzAnswers();
      expect(await azToken(FAKE_ADO_TENANT)).toMatchObject({
        status: 'signed-in',
        token: FAKE_ADO_TOKEN,
      });
    });

    it("names its tenant to anyone, and lists PR #9 from feature to the stub's token", async () => {
      const organizationUrl = `${ado.origin}/dash-smoke`;
      expect(await orgTenant(organizationUrl)).toBe(FAKE_ADO_TENANT);
      writeFileSync(join(dir, AZ_SIGNED_IN_FLAG), '');
      forgetAzAnswers();
      const access = { organizationUrl, project: 'smoke-3', auth: { kind: 'az' as const } };
      const listed = (await adoRequest(
        access,
        `smoke-3/_apis/git/repositories/smoke-3/pullrequests?${adoPrListQuery({ head: 'feature' })}`,
      )) as { value: unknown };
      expect(
        mapAdoPrList(listed.value, { organizationUrl, project: 'smoke-3', repository: 'smoke-3' }),
      ).toMatchObject([{ number: FAKE_ADO_PR.number, headRefName: 'feature' }]);
    });
  },
);
