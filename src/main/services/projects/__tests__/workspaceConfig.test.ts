import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadLocalConfig,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalConfig,
  writeWorkspaceConfig,
} from '../workspaceConfig';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-config-test-'));
});

afterEach(async () => {
  await removeDir(tmpDir);
});

function writeJson(rel: string, value: unknown): void {
  const abs = path.join(tmpDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify(value, null, 2));
}

describe('loadWorkspaceConfig — basic parsing', () => {
  it('returns null when no .dash/config.json exists', () => {
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });

  it('returns empty config when file has no recognised keys', () => {
    writeJson('.dash/config.json', {});
    expect(loadWorkspaceConfig(tmpDir)).toEqual({});
  });

  it('ignores the old worktree script keys', () => {
    writeJson('.dash/config.json', {
      setup: ['pnpm install'],
      teardown: 'not even an array',
      cwd: 'apps/web',
      taskDefaults: { useWorktree: false },
    });
    expect(loadWorkspaceConfig(tmpDir)).toEqual({ taskDefaults: { useWorktree: false } });
  });
});

describe('loadWorkspaceConfig — validation', () => {
  it('returns null when JSON is malformed', () => {
    const abs = path.join(tmpDir, '.dash', 'config.json');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, '{ this is not json');
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });

  it('returns null when root is not an object', () => {
    writeJson('.dash/config.json', ['pnpm install']);
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });
});

describe('loadWorkspaceConfig — config.local.json without config.json', () => {
  it('applies the local overlay onto an empty config', () => {
    writeJson('.dash/config.local.json', { taskDefaults: { dashAccess: true } });
    expect(loadWorkspaceConfig(tmpDir)).toEqual({ taskDefaults: { dashAccess: true } });
  });

  it('still returns null for a malformed config.json', () => {
    fs.mkdirSync(path.join(tmpDir, '.dash'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.dash/config.json'), '{ nope');
    writeJson('.dash/config.local.json', { taskDefaults: { dashAccess: true } });
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });
});

describe('a config file that is not a JSON object', () => {
  function writeRaw(rel: string, text: string): string {
    const abs = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    return abs;
  }

  it('is refused by the shared read, apart from a missing one', () => {
    expect(loadSharedWorkspaceConfig(tmpDir)).toBeNull();
    writeRaw('.dash/config.json', '{ nope');
    expect(() => loadSharedWorkspaceConfig(tmpDir)).toThrow(/config\.json can't be read as JSON/);
    writeRaw('.dash/config.json', '[1]');
    expect(() => loadSharedWorkspaceConfig(tmpDir)).toThrow(/config\.json isn't a JSON object/);
  });

  it('reads as none when it is empty, and is written then', () => {
    writeRaw('.dash/config.json', '  \n');
    expect(loadSharedWorkspaceConfig(tmpDir)).toBeNull();
    writeRaw('.dash/config.local.json', '');
    expect(loadLocalConfig(tmpDir)).toEqual({});
    writeWorkspaceConfig(tmpDir, { taskDefaults: { useWorktree: false } });
    expect(loadSharedWorkspaceConfig(tmpDir)).toEqual({ taskDefaults: { useWorktree: false } });
  });

  it('is never written over with defaults', () => {
    const abs = writeRaw('.dash/config.json', '{ nope');
    expect(() => writeWorkspaceConfig(tmpDir, { taskDefaults: { useWorktree: false } })).toThrow();
    expect(fs.readFileSync(abs, 'utf-8')).toBe('{ nope');
  });

  it('applies to config.local.json too', async () => {
    const abs = writeRaw('.dash/config.local.json', '"text"');
    expect(() => loadLocalConfig(tmpDir)).toThrow(/config\.local\.json/);
    await expect(saveLocalConfig(tmpDir, { taskDefaults: { extraArgs: '--x' } })).rejects.toThrow();
    expect(fs.readFileSync(abs, 'utf-8')).toBe('"text"');
  });
});
