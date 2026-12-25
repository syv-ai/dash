import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { parseWorktreeList } from '../gitWorktrees';

/**
 * `git worktree list --porcelain` prints one stanza per worktree, blank-line
 * separated: `worktree <path>`, `HEAD <sha>`, then `branch refs/heads/<name>`
 * (or `detached`), optionally followed by `locked` / `prunable` lines.
 */
const listing = [
  'worktree /repo',
  'HEAD 0000000000000000000000000000000000000001',
  'branch refs/heads/main',
  '',
  'worktree /repo/.claude/worktrees/fix-login-ab12cd',
  'HEAD 0000000000000000000000000000000000000002',
  'branch refs/heads/fix-login-ab12cd',
  '',
  'worktree /repo/.claude/worktrees/scratch',
  'HEAD 0000000000000000000000000000000000000003',
  'detached',
  '',
  'worktree /repo/.claude/worktrees/_reserve-9f9f9f',
  'HEAD 0000000000000000000000000000000000000004',
  'branch refs/heads/_reserve/9f9f9f',
  'prunable gitdir file points to non-existent location',
  '',
].join('\n');

describe('parseWorktreeList', () => {
  it("lists every worktree in the platform's spelling, a detached one without a branch", () => {
    const task = (name: string) => path.normalize(`/repo/.claude/worktrees/${name}`);
    expect(parseWorktreeList(listing)).toEqual([
      { path: path.normalize('/repo'), branch: 'main' },
      { path: task('fix-login-ab12cd'), branch: 'fix-login-ab12cd' },
      { path: task('scratch'), branch: null },
      // Prunable: git still refuses the branch until a prune.
      { path: task('_reserve-9f9f9f'), branch: '_reserve/9f9f9f' },
    ]);
  });

  it('handles branch names with slashes and paths with spaces', () => {
    expect(
      parseWorktreeList('worktree /Users/me/My Repo\nHEAD 00\nbranch refs/heads/feat/x/y\n'),
    ).toEqual([{ path: path.normalize('/Users/me/My Repo'), branch: 'feat/x/y' }]);
  });

  it('lists none for empty output', () => {
    expect(parseWorktreeList('')).toEqual([]);
  });
});
