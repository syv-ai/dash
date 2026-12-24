import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const broadcast = vi.fn();
vi.mock('@main/utils/broadcast', () => ({ broadcast: (...a: unknown[]) => broadcast(...a) }));

import { GitStatusWatcher, resolveGitDirs } from '../GitStatusWatcher';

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

/** The ids told of a change, in order. */
const notify = vi.fn<(id: string) => void>();
let watcher: GitStatusWatcher;

beforeEach(() => {
  watcher = new GitStatusWatcher({ notify });
});

afterEach(() => {
  watcher.dispose();
  notify.mockClear();
});

afterAll(async () => {
  await removeDir(root);
});

/** Stage a new file in `cwd`, which rewrites its index. */
const stage = (cwd: string, name: string) => {
  fs.writeFileSync(path.join(cwd, name), `${name}\n`);
  git(cwd, 'add', name);
};

/** Longer than the debounce: a change that was going to be told has been. */
const quiet = () => new Promise((r) => setTimeout(r, 1000));

/** Resolves once `id` was told of a change. */
const changed = (id: string) =>
  vi.waitFor(() => expect(notify).toHaveBeenCalledWith(id), {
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

describe('GitStatusWatcher.watch', () => {
  it("reports a change to a linked worktree's index", async () => {
    watcher.watch('wt', worktree);
    fs.writeFileSync(path.join(worktree, 'a.txt'), 'a\n');
    git(worktree, 'add', 'a.txt');
    await changed('wt');
  });

  it('tells every window by default', async () => {
    const app = new GitStatusWatcher();
    try {
      app.watch('app', repo);
      await vi.waitFor(
        () => {
          stage(repo, `app-${Date.now()}.txt`);
          expect(broadcast).toHaveBeenCalledWith('git:statusChanged', { id: 'app' });
        },
        { timeout: 6000, interval: 700 },
      );
    } finally {
      app.dispose();
    }
  });

  it("reports a change to a main checkout's index", async () => {
    watcher.watch('repo', repo);
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
    git(repo, 'add', 'b.txt');
    await changed('repo');
  });
});

describe('the git status watches', () => {
  it('watches each id once and counts it', () => {
    watcher.watch('a', repo);
    watcher.watch('a', repo);
    watcher.watch('b', worktree);
    expect(watcher.watchCount()).toBe(2);
    expect(watcher.isWatched('a')).toBe(true);
  });

  it('arms nothing for a plain folder', () => {
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain, { recursive: true });
    watcher.watch('plain', plain);
    expect(watcher.isWatched('plain')).toBe(false);
    expect(watcher.watchCount()).toBe(0);
  });

  it("arms nothing, and doesn't throw, when the git dir a worktree's .git names is gone", () => {
    const orphan = path.join(root, 'orphan');
    fs.mkdirSync(orphan, { recursive: true });
    fs.writeFileSync(path.join(orphan, '.git'), `gitdir: ${path.join(root, 'pruned')}\n`);
    expect(() => watcher.watch('orphan', orphan)).not.toThrow();
    expect(watcher.isWatched('orphan')).toBe(false);
  });

  it('tells nothing more once unwatched', async () => {
    watcher.watch('gone', repo);
    watcher.unwatch('gone');
    watcher.unwatch('gone');
    expect(watcher.isWatched('gone')).toBe(false);
    stage(repo, 'c.txt');
    await quiet();
    expect(notify).not.toHaveBeenCalled();
  });

  it('watches nothing once disposed, so a hold during quit opens no watch', () => {
    watcher.dispose();
    watcher.watch('late', repo);
    expect(watcher.isWatched('late')).toBe(false);
    expect(watcher.watchCount()).toBe(0);
  });

  it('closes every watch at stop', async () => {
    watcher.watch('x', repo);
    watcher.watch('y', worktree);
    watcher.dispose();
    expect(watcher.watchCount()).toBe(0);
    stage(repo, 'd.txt');
    stage(worktree, 'e.txt');
    await quiet();
    expect(notify).not.toHaveBeenCalled();
  });
});
