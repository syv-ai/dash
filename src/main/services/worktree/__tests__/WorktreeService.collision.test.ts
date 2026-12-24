import { describe, it, expect, afterEach, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
// A fixed short hash, so the test can put a folder where the next task's goes.
vi.mock('crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('crypto')>();
  return { ...real, randomBytes: () => Buffer.from([0xab, 0xcd, 0xef]) };
});

import { slugify } from '@shared/slug';
import { worktreeService } from '../WorktreeService';

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeDir(d);
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

describe('WorktreeService.createWorktree on a folder already there', () => {
  it('refuses it and leaves the folder as it was', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-wt-collide-'));
    dirs.push(root);
    const repo = path.join(root, 'app');
    git(root, 'init', '-q', '-b', 'main', repo);
    fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
    const taken = path.join(repo, '.claude', 'worktrees', `${slugify('Clash')}-abc`);
    fs.mkdirSync(taken, { recursive: true });
    fs.writeFileSync(path.join(taken, 'keep.txt'), 'mine\n');

    await expect(
      worktreeService.createWorktree(repo, 'Clash', { baseRef: 'main', projectId: 'p' }),
    ).rejects.toThrow('already exists');

    expect(fs.readFileSync(path.join(taken, 'keep.txt'), 'utf8')).toBe('mine\n');
  });
});
