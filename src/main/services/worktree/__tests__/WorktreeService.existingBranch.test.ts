import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

import { worktreeService } from '../WorktreeService';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** A clone of a bare origin that has `main` and `feat/remote-only`, plus a local-only `feat/local`. */
function cloneWithBranches(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-wt-branch-'));
  dirs.push(root);
  const origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', seed);
  fs.writeFileSync(path.join(seed, 'README.md'), 'hi\n');
  git(seed, 'add', '.');
  git(seed, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  git(seed, 'branch', 'feat/remote-only');
  git(seed, 'push', '-q', origin, 'main', 'feat/remote-only');
  const repo = path.join(root, 'app');
  git(root, 'clone', '-q', origin, repo);
  git(repo, 'branch', 'feat/local');
  return repo;
}

describe('WorktreeService.createWorktreeFromExistingBranch', () => {
  it('checks out a local branch as it is', async () => {
    const repo = cloneWithBranches();
    const info = await worktreeService.createWorktreeFromExistingBranch(repo, 'T', 'feat/local', {
      projectId: 'p',
    });
    expect(info.branch).toBe('feat/local');
    expect(git(info.path, 'branch', '--show-current')).toBe('feat/local');
  });

  it('creates a branch that tracks origin for one only origin has', async () => {
    const repo = cloneWithBranches();
    const info = await worktreeService.createWorktreeFromExistingBranch(
      repo,
      'T',
      'feat/remote-only',
      { projectId: 'p' },
    );
    expect(git(info.path, 'branch', '--show-current')).toBe('feat/remote-only');
    expect(git(repo, 'config', '--get', 'branch.feat/remote-only.merge')).toBe(
      'refs/heads/feat/remote-only',
    );
  });

  it('refuses a branch neither has, leaving no folder behind', async () => {
    const repo = cloneWithBranches();
    await expect(
      worktreeService.createWorktreeFromExistingBranch(repo, 'T', 'nope', { projectId: 'p' }),
    ).rejects.toThrow("Branch 'nope' not found");
    const worktrees = path.join(repo, '.claude', 'worktrees');
    expect(fs.existsSync(worktrees) ? fs.readdirSync(worktrees) : []).toEqual([]);
  });
});
