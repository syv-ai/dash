import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { parseAgentsJson } from '@main/services/session/supervisorSession';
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
      PATH: `/fx/cli-stubs${delimiter}/usr/bin`,
      DASH_SKIP_SHELL_ENV: '1',
      DASH_ADO_ORIGIN: 'http://127.0.0.1:4100',
      HOME: '/Users/me',
      DASH_USER_DATA_DIR: '/fx/userdata',
      DASH_CLAUDE_BIN: '/fx/claude-stub.sh',
      DASH_DEV_URL: 'http://localhost:5555',
      DASH_LINKS_DRY_RUN: '1',
      CLAUDE_CONFIG_DIR: '/fx/claude-config',
    });
  });
});

describe('fixturePlan', () => {
  it('seeds the orchestrator in the folder Dash gives it', () => {
    expect(plan.orchestrator.path).toBe(join(plan.userData, ORCHESTRATOR_FOLDER_NAME));
  });
});

describe.skipIf(process.platform === 'win32')('claudeStub', () => {
  let dir: string;
  let stub: string;
  const run = (...args: string[]) => execFileSync(stub, args, { encoding: 'utf8' });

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
});

describe.skipIf(process.platform === 'win32')('the gh stub', () => {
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

describe.skipIf(process.platform === 'win32')('the az stub and the stand-in Azure DevOps', () => {
  let dir: string;
  let ado: Awaited<ReturnType<typeof startFakeAdo>>;
  const path = process.env.PATH;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'az-stub-'));
    writeFileSync(join(dir, 'az'), AZ_STUB);
    chmodSync(join(dir, 'az'), 0o755);
    process.env.PATH = `${dir}${delimiter}${path}`;
    ado = await startFakeAdo();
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
});
