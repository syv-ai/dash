import { describe, it, expect } from 'vitest';
import type { BranchInfo } from '@shared/git';
import { isDirectCheckout, taskCheckout } from './checkout';

describe('isDirectCheckout', () => {
  it('new branch in a worktree is cut from origin/<name>, so local state is not used', () => {
    expect(isDirectCheckout({ createNewBranch: true, useWorktree: true })).toBe(false);
  });

  it('checking out an existing branch uses local state', () => {
    expect(isDirectCheckout({ createNewBranch: false, useWorktree: true })).toBe(true);
    expect(isDirectCheckout({ createNewBranch: false, useWorktree: false })).toBe(true);
  });

  it('new branch without a worktree switches the project checkout directly', () => {
    expect(isDirectCheckout({ createNewBranch: true, useWorktree: false })).toBe(true);
  });
});

describe('taskCheckout', () => {
  const branch: BranchInfo = {
    name: 'feat',
    ref: 'origin/feat',
    shortHash: 'abc1234',
    relativeDate: '',
    checkedOut: false,
  };
  const at = {
    repoHasNoCommits: false,
    useWorktree: true,
    createNewBranch: false,
    gitReady: true,
    branch,
    updateFromRemote: true,
    pushRemote: true,
  };

  it.each([
    [
      'no commits yet, even with a worktree asked for',
      { repoHasNoCommits: true },
      { kind: 'in-place-no-git' },
    ],
    [
      'a new branch in a worktree, cut from the base',
      { createNewBranch: true },
      { kind: 'worktree-new-branch', baseRef: 'origin/feat', pushRemote: true },
    ],
    [
      'an existing branch in a worktree',
      {},
      { kind: 'worktree-existing', branch: 'feat', updateFromRemote: true },
    ],
    [
      "the main task's branch, whatever branch is picked: a new one from its local ref",
      { mainTaskBranch: 'release-1a', branch: null },
      { kind: 'worktree-new-branch', baseRef: 'refs/heads/release-1a', pushRemote: true },
    ],
    [
      "the main task's branch without a worktree: the project folder as picked",
      { mainTaskBranch: 'release-1a', useWorktree: false },
      { kind: 'in-place-checkout', branch: 'feat', updateFromRemote: true },
    ],
    ['a worktree with no branch: nothing to create', { branch: null }, null],
    [
      'the branch checked out in the project folder',
      { useWorktree: false },
      { kind: 'in-place-checkout', branch: 'feat', updateFromRemote: true },
    ],
    [
      'no git: the project folder as it is',
      { useWorktree: false, gitReady: false },
      { kind: 'in-place-no-git' },
    ],
  ] as const)('%s', (_, change, want) => {
    expect(taskCheckout({ ...at, ...change })).toEqual(want);
  });
});
