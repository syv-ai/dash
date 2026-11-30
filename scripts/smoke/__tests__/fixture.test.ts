import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { claudeStub, fixtureEnv, fixturePlan, GH_SIGNED_IN_FLAG, GH_STUB } from '../fixture.mjs';
import { githubBranchPrsFrom } from '@main/services/forge/githubPr';
import { GithubService } from '@main/services/forge';
import { parseAgentsJson } from '@main/services/session/supervisorSession';
import { compareClaudeVersions, parseClaudeVersion } from '@main/claudeContract/claudeVersions';
import { MIN_CLAUDE_VERSION } from '@main/services/claude/claudeCli';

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

  it("keeps the instance off your own Dash, data, Claude config and gh login, with the caller's env otherwise", () => {
    expect(fixtureEnv(plan, 'http://localhost:5555', callers)).toEqual({
      PATH: `/fx/gh-stub${delimiter}/usr/bin`,
      HOME: '/Users/me',
      DASH_USER_DATA_DIR: '/fx/userdata',
      DASH_CLAUDE_BIN: '/fx/claude-stub.sh',
      DASH_DEV_URL: 'http://localhost:5555',
      CLAUDE_CONFIG_DIR: '/fx/claude-config',
    });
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

  it("lists each task's job as Dash parses `agents --json`", () => {
    const tasks = fixturePlan("/it's here").tasks;
    expect(parseAgentsJson(run('agents', '--json'))).toMatchObject(
      tasks.map((t) => ({ id: t.jobId, sessionId: t.sessionId, cwd: t.path, kind: 'background' })),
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
    expect(await GithubService.checkAvailableAfresh()).toBe(false);
    writeFileSync(join(dir, GH_SIGNED_IN_FLAG), '');
    expect(await GithubService.checkAvailableAfresh()).toBe(true);
    const listed = execFileSync(join(dir, 'gh'), ['pr', 'list', '--json', 'x'], {
      encoding: 'utf8',
    });
    expect(githubBranchPrsFrom(JSON.parse(listed))).toMatchObject([{ number: 7, state: 'open' }]);
  });
});
