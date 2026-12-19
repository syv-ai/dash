import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const broadcast = vi.fn();
vi.mock('@main/utils/broadcast', () => ({ broadcast: (...a: unknown[]) => broadcast(...a) }));

import {
  gitWatchCount,
  isGitStatusWatched,
  resolveGitDirs,
  stopGitStatusWatches,
  unwatchGitStatus,
  watchGitStatus,
} from '../gitStatusWatch';

/** Real git: a repository and a linked worktree of it, whose `.git` is a file. */
let root: string;
let repo: string;
let worktree: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    stdio: 'ignore',
  });

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-watch-')));
  repo = path.join(root, 'repo');
  worktree = path.join(root, 'wt');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(repo, 'worktree', 'add', '-q', '-b', 'side', worktree);
});

afterEach(() => {
  stopGitStatusWatches();
  broadcast.mockClear();
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Stage a new file in `cwd`, which rewrites its index. */
const stage = (cwd: string, name: string) => {
  fs.writeFileSync(path.join(cwd, name), `${name}\n`);
  git(cwd, 'add', name);
};

/** Longer than the debounce: a change that was going to be told has been. */
const quiet = () => new Promise((r) => setTimeout(r, 1000));

/** Resolves once `git:statusChanged` went out for `id`. */
const changed = (id: string) =>
  vi.waitFor(() => expect(broadcast).toHaveBeenCalledWith('git:statusChanged', { id }), {
    timeout: 4000,
    interval: 50,
  });

describe('resolveGitDirs', () => {
  it("is the checkout's .git folder for both in a main checkout", () => {
    const dotGit = path.join(repo, '.git');
    expect(resolveGitDirs(repo)).toEqual({ gitDir: dotGit, commonDir: dotGit });
  });

  it("follows a worktree's .git file to its own dir and the shared one", () => {
    expect(resolveGitDirs(worktree)).toEqual({
      gitDir: path.join(repo, '.git', 'worktrees', 'wt'),
      commonDir: path.join(repo, '.git'),
    });
  });

  it('falls back to <cwd>/.git outside a repository', () => {
    const dotGit = path.join(root, '.git');
    expect(resolveGitDirs(root)).toEqual({ gitDir: dotGit, commonDir: dotGit });
  });
});

describe('watchGitStatus', () => {
  it("reports a change to a linked worktree's index", async () => {
    watchGitStatus('wt', worktree);
    fs.writeFileSync(path.join(worktree, 'a.txt'), 'a\n');
    git(worktree, 'add', 'a.txt');
    await changed('wt');
  });

  it("reports a change to a main checkout's index", async () => {
    watchGitStatus('repo', repo);
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
    git(repo, 'add', 'b.txt');
    await changed('repo');
  });
});

describe('the git status watches', () => {
  it('watches each id once and counts it', () => {
    watchGitStatus('a', repo);
    watchGitStatus('a', repo);
    watchGitStatus('b', worktree);
    expect(gitWatchCount()).toBe(2);
    expect(isGitStatusWatched('a')).toBe(true);
  });

  it('arms nothing for a plain folder', () => {
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain, { recursive: true });
    watchGitStatus('plain', plain);
    expect(isGitStatusWatched('plain')).toBe(false);
    expect(gitWatchCount()).toBe(0);
  });

  it('tells nothing more once unwatched', async () => {
    watchGitStatus('gone', repo);
    unwatchGitStatus('gone');
    unwatchGitStatus('gone');
    expect(isGitStatusWatched('gone')).toBe(false);
    stage(repo, 'c.txt');
    await quiet();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('closes every watch at stop', async () => {
    watchGitStatus('x', repo);
    watchGitStatus('y', worktree);
    stopGitStatusWatches();
    expect(gitWatchCount()).toBe(0);
    stage(repo, 'd.txt');
    stage(worktree, 'e.txt');
    await quiet();
    expect(broadcast).not.toHaveBeenCalled();
  });
});
