import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { gitDirs, readHeadBranch } from '../gitPresence';
import { getCurrentBranch } from '../gitBranches';

/*
 * Git itself is the oracle: for each checkout, what the files say must be
 * what `git branch --show-current` and `git rev-parse --git-path` answer.
 */
let root: string;
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

type Checkout =
  | 'main'
  | 'subdirectory'
  | 'nestedWorktree'
  | 'detachedWorktree'
  | 'relativeWorktree'
  | 'unborn';
const checkouts = {} as Record<Checkout, string>;

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-dirs-')));
  const main = path.join(root, 'main');
  fs.mkdirSync(path.join(main, 'src', 'deep'), { recursive: true });
  run(main, 'init', '-q', '-b', 'feat/one');
  run(main, 'commit', '-q', '--allow-empty', '-m', 'one');
  checkouts.main = main;
  checkouts.subdirectory = path.join(main, 'src', 'deep');
  // Dash's own layout: a task's worktree inside the project.
  run(main, 'worktree', 'add', '-q', '-b', 'task/a', '.claude/worktrees/a');
  checkouts.nestedWorktree = path.join(main, '.claude', 'worktrees', 'a');
  run(main, 'worktree', 'add', '-q', '--detach', path.join(root, 'detached'));
  checkouts.detachedWorktree = path.join(root, 'detached');
  // A relative `gitdir:` (git 2.48's --relative-paths), written by hand for older gits.
  const rel = path.join(root, 'rel');
  run(main, 'worktree', 'add', '-q', '-b', 'rel', rel);
  // Git hides its `.git` file on Windows, where a hidden file can't be written over.
  fs.rmSync(path.join(rel, '.git'));
  fs.writeFileSync(path.join(rel, '.git'), 'gitdir: ../main/.git/worktrees/rel\n');
  checkouts.relativeWorktree = rel;
  const unborn = path.join(root, 'unborn');
  fs.mkdirSync(unborn);
  run(unborn, 'init', '-q', '-b', 'empty');
  checkouts.unborn = unborn;
});

afterAll(() => removeDir(root));

describe('readHeadBranch', () => {
  it.each<Checkout>([
    'main',
    'subdirectory',
    'nestedWorktree',
    'detachedWorktree',
    'relativeWorktree',
    'unborn',
  ])('names the branch git names in a %s checkout', (name) => {
    const dir = checkouts[name];
    expect(readHeadBranch(dir)).toBe(run(dir, 'branch', '--show-current') || null);
  });

  it('leaves to git a branch that is itself a symbolic ref', () => {
    const dir = checkouts.main;
    run(dir, 'symbolic-ref', 'refs/heads/alias', 'refs/heads/feat/one');
    run(dir, 'checkout', '-q', 'alias');
    try {
      expect(readHeadBranch(dir)).toBeUndefined();
    } finally {
      run(dir, 'checkout', '-q', 'feat/one');
    }
  });

  it('leaves a folder in no repository, or one that is gone, to git', () => {
    expect(readHeadBranch(os.tmpdir())).toBeUndefined();
    expect(readHeadBranch(path.join(checkouts.main, 'missing'))).toBeUndefined();
  });
});

describe('gitDirs', () => {
  it.each<Checkout>(['main', 'subdirectory', 'nestedWorktree', 'relativeWorktree'])(
    'puts info/exclude where git does in a %s checkout',
    (name) => {
      const dir = checkouts[name];
      const theirs = path.resolve(dir, run(dir, 'rev-parse', '--git-path', 'info/exclude'));
      const dirs = gitDirs(dir);
      expect(dirs && path.join(dirs.commonDir, 'info', 'exclude')).toBe(theirs);
    },
  );

  it('is null outside a repository', () => {
    expect(gitDirs(path.join(root, 'nowhere'))).toBeNull();
  });
});

describe('getCurrentBranch', () => {
  // The point is a task switch spawning nothing for it: with git off PATH it still answers.
  it('reads the branch without running git', async () => {
    const pathVar = process.env.PATH;
    process.env.PATH = '';
    try {
      expect(await getCurrentBranch(checkouts.nestedWorktree)).toBe('task/a');
    } finally {
      process.env.PATH = pathVar;
    }
  });
});
