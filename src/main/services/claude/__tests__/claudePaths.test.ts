import { execFileSync } from 'child_process';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ClaudeHome, DEFAULT_HOME, isWorkspaceTrusted, encodeProjectPath } from '../claudePaths';
import { installDriftReporter } from '@main/claudeContract/driftReporter';
import type { DriftReport } from '@main/claudeContract/types';

describe('encodeProjectPath', () => {
  // Real directory names Claude Code 2.1.282 created under ~/.claude/projects.
  it.each([
    [
      '/home/fabian-scott/Documents/Git-Projects/dash',
      '-home-fabian-scott-Documents-Git-Projects-dash',
    ],
    [
      '/home/fabian-scott/Documents/Git-Projects/dash/.claude/worktrees/claude-s-memories-f6c',
      '-home-fabian-scott-Documents-Git-Projects-dash--claude-worktrees-claude-s-memories-f6c',
    ],
  ])('encodes %s like Claude Code', (input, expected) => {
    expect(encodeProjectPath(input)).toBe(expected);
  });

  it('hyphenates every non-alphanumeric character, on every platform', () => {
    expect(encodeProjectPath('/tmp/a:b_c d.e')).toBe('-tmp-a-b-c-d-e');
    expect(encodeProjectPath('C:\\Users\\foo')).toBe('C--Users-foo');
  });

  it('truncates names over 200 chars and appends a base36 hash of the raw path', () => {
    const long = '/home/u/' + 'very-long-directory-name/'.repeat(9) + 'repo';
    expect(encodeProjectPath(long)).toBe(
      '-home-u-very-long-directory-name-very-long-directory-name-very-long-directory-name-very-long-directory-name-very-long-directory-name-very-long-directory-name-very-long-directory-name-very-long-directo-xabdzz',
    );
  });

  it('leaves names of exactly 200 chars untouched', () => {
    const p = '/' + 'a'.repeat(199);
    expect(encodeProjectPath(p)).toBe('-' + 'a'.repeat(199));
  });
});

describe('DEFAULT_HOME', () => {
  const original = process.env.CLAUDE_CONFIG_DIR;
  const originalName = process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
  afterEach(() => {
    if (original === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = original;
    if (originalName === undefined) delete process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
    else process.env.CLAUDE_CODE_PROJECT_DIR_NAME = originalName;
  });

  it('uses CLAUDE_CODE_PROJECT_DIR_NAME for every cwd, beside a custom config dir only', () => {
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = 'work';
    delete process.env.CLAUDE_CONFIG_DIR;
    expect(DEFAULT_HOME.projectDir('/repo')).toBe(
      path.join(os.homedir(), '.claude', 'projects', '-repo'),
    );

    process.env.CLAUDE_CONFIG_DIR = '/srv/tenant-a';
    expect(DEFAULT_HOME.projectDir('/repo')).toBe(path.normalize('/srv/tenant-a/projects/work'));
    expect(DEFAULT_HOME.projectDir('/elsewhere')).toBe(
      path.normalize('/srv/tenant-a/projects/work'),
    );
  });

  it.each(['', 'has space', '../up', 'con', 'a'.repeat(65)])(
    'ignores the project dir name %j, as Claude Code does',
    (name) => {
      process.env.CLAUDE_CONFIG_DIR = '/srv/tenant-a';
      process.env.CLAUDE_CODE_PROJECT_DIR_NAME = name;
      expect(DEFAULT_HOME.projectDir('/repo')).toBe(path.normalize('/srv/tenant-a/projects/-repo'));
    },
  );

  it('keeps its state file beside a custom config dir, else in the home directory', () => {
    delete process.env.CLAUDE_CONFIG_DIR;
    expect(DEFAULT_HOME.stateFile()).toBe(path.join(os.homedir(), '.claude.json'));
    process.env.CLAUDE_CONFIG_DIR = '/srv/tenant-a';
    expect(DEFAULT_HOME.stateFile()).toBe(path.normalize('/srv/tenant-a/.claude.json'));
  });

  it('defaults to ~/.claude', () => {
    delete process.env.CLAUDE_CONFIG_DIR;
    expect(DEFAULT_HOME.configDir()).toBe(path.join(os.homedir(), '.claude'));
  });

  it('honours CLAUDE_CONFIG_DIR, treating empty as unset', () => {
    process.env.CLAUDE_CONFIG_DIR = '/tmp/alt-claude';
    expect(DEFAULT_HOME.configDir()).toBe('/tmp/alt-claude');
    process.env.CLAUDE_CONFIG_DIR = '';
    expect(DEFAULT_HOME.configDir()).toBe(path.join(os.homedir(), '.claude'));
  });

  it('places a cwd under <config dir>/projects/<encoded>', () => {
    process.env.CLAUDE_CONFIG_DIR = '/tmp/alt-claude';
    expect(DEFAULT_HOME.projectDir('/repo/.claude/worktrees/x')).toBe(
      path.normalize('/tmp/alt-claude/projects/-repo--claude-worktrees-x'),
    );
  });

  it('places user settings under the config dir', () => {
    process.env.CLAUDE_CONFIG_DIR = '/tmp/alt-claude';
    expect(DEFAULT_HOME.userSettingsFile()).toBe(path.normalize('/tmp/alt-claude/settings.json'));
    delete process.env.CLAUDE_CONFIG_DIR;
    expect(DEFAULT_HOME.userSettingsFile()).toBe(
      path.join(os.homedir(), '.claude', 'settings.json'),
    );
  });
});

describe('a home of its own folder', () => {
  const home = new ClaudeHome('second', '/srv/second');
  beforeEach(() => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/srv/dashs-own');
    vi.stubEnv('CLAUDE_CODE_PROJECT_DIR_NAME', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("keeps everything in its folder, whatever Dash's own environment names", () => {
    expect([
      home.configDir(),
      home.stateFile(),
      home.userSettingsFile(),
      home.projectsDir(),
      home.projectDir('/repo'),
      home.jobsDir(),
    ]).toEqual([
      // As it was given: only what is joined to it is spelled the platform's way.
      '/srv/second',
      ...[
        '/srv/second/.claude.json',
        '/srv/second/settings.json',
        '/srv/second/projects',
        '/srv/second/projects/-repo',
        '/srv/second/jobs',
      ].map(path.normalize),
    ]);
  });

  it('gives its folder to what starts there; the default home only one Dash was given', () => {
    expect(home.env()).toEqual({ CLAUDE_CONFIG_DIR: '/srv/second' });
    expect(DEFAULT_HOME.env()).toEqual({ CLAUDE_CONFIG_DIR: '/srv/dashs-own' });
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    expect(home.env()).toEqual({ CLAUDE_CONFIG_DIR: '/srv/second' });
    expect(DEFAULT_HOME.env()).toEqual({});
  });

  it('pins one project dir name, as the sessions there find its folder in their environment', () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    vi.stubEnv('CLAUDE_CODE_PROJECT_DIR_NAME', 'work');
    expect(home.projectDir('/repo')).toBe(path.normalize('/srv/second/projects/work'));
  });
});

describe('isWorkspaceTrusted', () => {
  const original = process.env.CLAUDE_CONFIG_DIR;
  const drift: DriftReport[] = [];
  beforeEach(() => {
    drift.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    installDriftReporter({ dir: null, send: (r) => (drift.push(r), true) });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (original === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = original;
  });

  it('reads the trust flag Claude Code records per root', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-trust-'));
    process.env.CLAUDE_CONFIG_DIR = dir;
    fs.writeFileSync(
      path.join(dir, '.claude.json'),
      JSON.stringify({
        projects: { '/repo/a': { hasTrustDialogAccepted: true }, '/repo/b': {} },
      }),
    );
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/a')).toBe(true);
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/b')).toBe(false);
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/c')).toBe(false);
    expect(drift).toEqual([]);
    await removeDir(dir);
  });

  it('asks the home it is given: trust in one is none in another', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-trust-'));
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'own');
    const second = new ClaudeHome('second', path.join(dir, 'second'));
    fs.mkdirSync(second.configDir());
    fs.writeFileSync(
      second.stateFile(),
      JSON.stringify({ projects: { '/repo/a': { hasTrustDialogAccepted: true } } }),
    );
    expect(await isWorkspaceTrusted(second, '/repo/a')).toBe(true);
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/a')).toBe(false);
    await removeDir(dir);
  });

  it('reports a state file of another shape as drift, and reads its folder as not trusted', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-trust-'));
    process.env.CLAUDE_CONFIG_DIR = dir;
    fs.writeFileSync(
      path.join(dir, '.claude.json'),
      JSON.stringify({ projects: { '/repo/a': { hasTrustDialogAccepted: 'yes' } } }),
    );
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/a')).toBe(false);
    expect(drift).toEqual([
      expect.objectContaining({
        source: 'claude-state',
        kind: 'wrong-type',
        path: 'projects.*.hasTrustDialogAccepted',
      }),
    ]);
    await removeDir(dir);
  });

  it("counts a linked worktree as trusted when its repo is (Claude Code records the repo's root)", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-trust-')));
    const repo = path.join(dir, 'repo');
    const wt = path.join(repo, '.claude', 'worktrees', 'task-1');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    fs.mkdirSync(repo);
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'a');
    git('worktree', 'add', '-q', '-b', 'task-1', wt);
    process.env.CLAUDE_CONFIG_DIR = dir;
    const trust = (projects: Record<string, unknown>) =>
      fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ projects }));

    trust({});
    expect(await isWorkspaceTrusted(DEFAULT_HOME, wt)).toBe(false);
    trust({ [repo]: { hasTrustDialogAccepted: true } });
    expect(await isWorkspaceTrusted(DEFAULT_HOME, wt)).toBe(true);
    // Only the repo itself counts, not any folder above it.
    trust({ [dir]: { hasTrustDialogAccepted: true } });
    expect(await isWorkspaceTrusted(DEFAULT_HOME, wt)).toBe(false);
    await removeDir(dir);
  });

  it('finds a Windows folder under the spelling it was recorded in, whichever that is', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-trust-'));
    process.env.CLAUDE_CONFIG_DIR = dir;
    const trust = (folder: string) =>
      fs.writeFileSync(
        path.join(dir, '.claude.json'),
        JSON.stringify({ projects: { [folder]: { hasTrustDialogAccepted: true } } }),
      );
    for (const recorded of ['C:\\work\\app', 'C:/work/app', 'c:/Work/App']) {
      trust(recorded);
      expect(await isWorkspaceTrusted(DEFAULT_HOME, 'C:\\work\\app'), recorded).toBe(true);
      expect(await isWorkspaceTrusted(DEFAULT_HOME, 'C:\\work\\app\\sub'), recorded).toBe(false);
      expect(await isWorkspaceTrusted(DEFAULT_HOME, 'C:\\work\\app2'), recorded).toBe(false);
    }
    await removeDir(dir);
  });

  it('is false, and reports nothing, when the state file is missing or unreadable', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-trust-'));
    process.env.CLAUDE_CONFIG_DIR = dir;
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/a')).toBe(false);
    fs.writeFileSync(path.join(dir, '.claude.json'), '{not json');
    expect(await isWorkspaceTrusted(DEFAULT_HOME, '/repo/a')).toBe(false);
    expect(drift).toEqual([]);
    await removeDir(dir);
  });
});
