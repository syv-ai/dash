import { describe, it, expect, afterEach, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import {
  loadLocalConfig,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalConfig,
  writeWorkspaceConfig,
} from '../workspaceConfig';

function tmpProject(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dash-wsc-'));
}

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeDir(d);
});

describe('loadWorkspaceConfig taskDefaults', () => {
  it('parses a valid taskDefaults block', () => {
    const proj = tmpProject();
    dirs.push(proj);
    fs.mkdirSync(path.join(proj, '.dash'));
    fs.writeFileSync(
      path.join(proj, '.dash', 'config.json'),
      JSON.stringify({
        taskDefaults: {
          baseRef: 'origin/main',
          permissionMode: 'acceptEdits',
          useWorktree: false,
          contextPrompt: 'Be concise.',
        },
      }),
    );
    const cfg = loadWorkspaceConfig(proj);
    expect(cfg?.taskDefaults).toEqual({
      baseRef: 'origin/main',
      permissionMode: 'acceptEdits',
      useWorktree: false,
      contextPrompt: 'Be concise.',
    });
  });

  it('drops an invalid permissionMode but keeps the other defaults', () => {
    const proj = tmpProject();
    dirs.push(proj);
    fs.mkdirSync(path.join(proj, '.dash'));
    fs.writeFileSync(
      path.join(proj, '.dash', 'config.json'),
      JSON.stringify({ taskDefaults: { permissionMode: 'nope', useWorktree: false } }),
    );
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toEqual({ useWorktree: false });
  });
});

function writeDash(proj: string, file: string, content: unknown): void {
  fs.mkdirSync(path.join(proj, '.dash'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.dash', file), JSON.stringify(content));
}

describe('loadWorkspaceConfig taskDefaults.dashAccess', () => {
  it('parses a boolean dashAccess', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', { taskDefaults: { dashAccess: true } });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toEqual({ dashAccess: true });
  });

  it('drops a non-boolean dashAccess', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', { taskDefaults: { dashAccess: 'yes' } });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toBeUndefined();
  });
});

describe('loadWorkspaceConfig config.local.json taskDefaults overlay', () => {
  it('overlays the shared taskDefaults key by key', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', { taskDefaults: { dashAccess: true, baseRef: 'main' } });
    writeDash(proj, 'config.local.json', { taskDefaults: { dashAccess: false } });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toEqual({ dashAccess: false, baseRef: 'main' });
  });

  it('applies every field from the local file, dropping invalid ones', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', {
      taskDefaults: { permissionMode: 'acceptEdits', contextPrompt: 'shared' },
    });
    writeDash(proj, 'config.local.json', {
      taskDefaults: {
        baseRef: 'origin/dev',
        permissionMode: 'nope',
        useWorktree: false,
        contextPrompt: 'mine',
      },
    });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toEqual({
      baseRef: 'origin/dev',
      permissionMode: 'acceptEdits',
      useWorktree: false,
      contextPrompt: 'mine',
    });
  });

  it('adds taskDefaults when only the local file has them', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', {});
    writeDash(proj, 'config.local.json', { taskDefaults: { dashAccess: true } });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toEqual({ dashAccess: true });
  });
});

describe('loadSharedWorkspaceConfig', () => {
  it('reads config.json and ignores config.local.json', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', { taskDefaults: { dashAccess: true } });
    writeDash(proj, 'config.local.json', {
      taskDefaults: { dashAccess: false, baseRef: 'origin/dev' },
    });
    expect(loadSharedWorkspaceConfig(proj)).toEqual({
      taskDefaults: { dashAccess: true },
    });
    // The merged read still overlays the local file.
    expect(loadWorkspaceConfig(proj)).toEqual({
      taskDefaults: { dashAccess: false, baseRef: 'origin/dev' },
    });
  });

  it('returns null without a config.json, even when a local file exists', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.local.json', { taskDefaults: { dashAccess: true } });
    expect(loadSharedWorkspaceConfig(proj)).toBeNull();
  });
});

describe('writeWorkspaceConfig', () => {
  it('round-trips and preserves unknown keys', () => {
    const proj = tmpProject();
    dirs.push(proj);
    fs.mkdirSync(path.join(proj, '.dash'));
    fs.writeFileSync(
      path.join(proj, '.dash', 'config.json'),
      JSON.stringify({ setup: ['pnpm install'], custom: { keep: true } }),
    );
    writeWorkspaceConfig(proj, { taskDefaults: { baseRef: 'origin/main' } });
    const raw = JSON.parse(fs.readFileSync(path.join(proj, '.dash', 'config.json'), 'utf-8'));
    expect(raw.taskDefaults).toEqual({ baseRef: 'origin/main' });
    expect(raw.setup).toEqual(['pnpm install']); // an old key nobody reads, left alone
    expect(raw.custom).toEqual({ keep: true }); // untouched unknown key
  });

  it('creates .dash/ when missing', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeWorkspaceConfig(proj, { taskDefaults: { useWorktree: true } });
    expect(fs.existsSync(path.join(proj, '.dash', 'config.json'))).toBe(true);
  });
});

describe('local-only extraArgs', () => {
  it('reads extraArgs from config.local.json only, and names it when config.json sets it', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', { taskDefaults: { extraArgs: '--mcp-config evil.json' } });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toBeUndefined();
    expect(loadSharedWorkspaceConfig(proj)?.ignoredLocalOnlyKeys).toEqual([
      'taskDefaults.extraArgs',
    ]);
    writeDash(proj, 'config.local.json', { taskDefaults: { extraArgs: ' --chrome ' } });
    expect(loadWorkspaceConfig(proj)?.taskDefaults).toEqual({ extraArgs: '--chrome' });
    expect(loadLocalConfig(proj)).toEqual({ taskDefaults: { extraArgs: '--chrome' } });
  });

  it('writes local-only defaults and keeps the rest of config.local.json', async () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.local.json', { custom: 1, taskDefaults: { dashAccess: true } });
    await saveLocalConfig(proj, { taskDefaults: { extraArgs: '--chrome' } });
    const file = path.join(proj, '.dash', 'config.local.json');
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({
      custom: 1,
      taskDefaults: { dashAccess: true, extraArgs: '--chrome' },
    });
    await saveLocalConfig(proj, { taskDefaults: { extraArgs: '  ' } });
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({
      custom: 1,
      taskDefaults: { dashAccess: true },
    });
  });
});

describe('session.appendSystemPrompt', () => {
  it('reads it from config.json, trimmed, and writes it back beside taskDefaults', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', { session: { appendSystemPrompt: ' Use pnpm. ' } });
    expect(loadWorkspaceConfig(proj)?.session).toEqual({ appendSystemPrompt: 'Use pnpm.' });
    writeWorkspaceConfig(proj, { taskDefaults: { useWorktree: true }, session: undefined });
    expect(loadSharedWorkspaceConfig(proj)).toEqual({ taskDefaults: { useWorktree: true } });
    writeWorkspaceConfig(proj, { session: { appendSystemPrompt: 'Be brief.' } });
    expect(loadSharedWorkspaceConfig(proj)?.session).toEqual({ appendSystemPrompt: 'Be brief.' });
  });

  it('saves local-only defaults out of git, in a repository and in a plain folder alike', async () => {
    const repo = tmpProject();
    const plain = tmpProject();
    dirs.push(repo, plain);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    await saveLocalConfig(repo, { taskDefaults: { extraArgs: '--chrome' } });
    const exclude = fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf-8');
    expect(exclude.split('\n')).toContain('.dash/config.local.json');
    await saveLocalConfig(plain, { taskDefaults: { extraArgs: '--chrome' } });
    expect(loadLocalConfig(plain)).toEqual({ taskDefaults: { extraArgs: '--chrome' } });
  });
});

describe('local-only session.autoCompactWindow', () => {
  it('reads it from config.local.json only, over the shared session, and names a shared one', () => {
    const proj = tmpProject();
    dirs.push(proj);
    writeDash(proj, 'config.json', {
      session: { appendSystemPrompt: 'Use pnpm.', autoCompactWindow: 200_000 },
    });
    expect(loadWorkspaceConfig(proj)?.session).toEqual({ appendSystemPrompt: 'Use pnpm.' });
    expect(loadSharedWorkspaceConfig(proj)?.ignoredLocalOnlyKeys).toEqual([
      'session.autoCompactWindow',
    ]);
    writeDash(proj, 'config.local.json', { session: { autoCompactWindow: 600_000 } });
    expect(loadWorkspaceConfig(proj)?.session).toEqual({
      appendSystemPrompt: 'Use pnpm.',
      autoCompactWindow: 600_000,
    });
    expect(loadLocalConfig(proj)).toEqual({ session: { autoCompactWindow: 600_000 } });
  });

  it.each([99_999, 250_000.5, '600000', null])(
    'drops %s, which Claude Code would ignore, and says so in the log',
    (v) => {
      const proj = tmpProject();
      dirs.push(proj);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      writeDash(proj, 'config.local.json', { session: { autoCompactWindow: v } });
      expect(loadWorkspaceConfig(proj)?.session).toBeUndefined();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('session.autoCompactWindow'));
      log.mockRestore();
    },
  );

  it('sets one section and leaves the other, and what Dash does not model, as they were', async () => {
    const proj = tmpProject();
    dirs.push(proj);
    const file = path.join(proj, '.dash', 'config.local.json');
    const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
    writeDash(proj, 'config.local.json', { taskDefaults: { extraArgs: '--chrome' } });
    await saveLocalConfig(proj, { session: { autoCompactWindow: 600_000 } });
    await saveLocalConfig(proj, { taskDefaults: { addDirs: ['/a'] } });
    expect(onDisk()).toEqual({
      taskDefaults: { addDirs: ['/a'] },
      session: { autoCompactWindow: 600_000 },
    });
    writeDash(proj, 'config.local.json', { session: { autoCompactWindow: 600_000, mine: 1 } });
    await saveLocalConfig(proj, { session: {} });
    expect(onDisk()).toEqual({ session: { mine: 1 } });
  });
});

describe('local-only sidebarTabs', () => {
  it('reads and writes them in config.local.json only, and names shared ones', async () => {
    const proj = tmpProject();
    dirs.push(proj);
    const shared = { sidebarTabs: { prs: 'hide' } };
    writeDash(proj, 'config.json', shared);
    expect(loadLocalConfig(proj)).toEqual({});
    expect(loadSharedWorkspaceConfig(proj)).toEqual({ ignoredLocalOnlyKeys: ['sidebarTabs'] });

    await saveLocalConfig(proj, { session: { autoCompactWindow: 600_000 } });
    await saveLocalConfig(proj, { sidebarTabs: { history: 'hide', issues: 'show' } });
    expect(loadLocalConfig(proj)).toEqual({
      session: { autoCompactWindow: 600_000 },
      sidebarTabs: { history: 'hide', issues: 'show' },
    });
    // A tab left out inherits again.
    await saveLocalConfig(proj, { sidebarTabs: { issues: 'show' } });
    expect(loadLocalConfig(proj).sidebarTabs).toEqual({ issues: 'show' });
    const config = fs.readFileSync(path.join(proj, '.dash', 'config.json'), 'utf-8');
    expect(JSON.parse(config)).toEqual(shared);
  });
});
