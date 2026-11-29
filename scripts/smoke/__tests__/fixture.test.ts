import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeStub, exportLines, fixtureEnv, fixturePlan } from '../fixture.mjs';
import { parseAgentsJson } from '@main/services/session/supervisorSession';
import { compareClaudeVersions, parseClaudeVersion } from '@main/claudeContract/claudeVersions';
import { MIN_CLAUDE_VERSION } from '@main/services/claude/claudeCli';

const plan = fixturePlan('/fx');

describe('fixturePlan', () => {
  it('puts one task in each of two projects, in the project folder', () => {
    expect(plan.projects.map((p) => p.path)).toEqual([
      '/fx/projects/smoke-1',
      '/fx/projects/smoke-2',
    ]);
    expect(plan.tasks.map((t) => [t.projectId, t.path])).toEqual(
      plan.projects.map((p) => [p.id, p.path]),
    );
  });

  it('gives every task its own job and session', () => {
    expect(new Set(plan.tasks.map((t) => t.jobId)).size).toBe(2);
    expect(new Set(plan.tasks.map((t) => t.sessionId)).size).toBe(2);
  });

  it('keeps the instance off your own data and Claude config', () => {
    expect(fixtureEnv(plan)).toEqual({
      DASH_USER_DATA_DIR: '/fx/userdata',
      DASH_CLAUDE_BIN: '/fx/claude-stub.sh',
      CLAUDE_CONFIG_DIR: '/fx/claude-config',
    });
  });
});

describe('exportLines', () => {
  it('quotes each value for the shell', () => {
    expect(exportLines({ A: '/x y', B: "it's" })).toBe(`export A='/x y'\nexport B='it'\\''s'`);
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
