import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GitService } from '../GitService';

/** Real git: a repo with `a.txt` and `b.txt` committed; each test leaves it clean. */
let root: string;
let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (rel: string, text: string) => fs.writeFileSync(path.join(repo, rel), text);
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8');
/** `git status --porcelain` lines, by path. */
const status = () =>
  git('status', '--porcelain')
    .split('\n')
    .filter(Boolean)
    .sort((a, b) => a.slice(3).localeCompare(b.slice(3)));

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-index-'));
  repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  write('a.txt', 'a\n');
  write('b.txt', 'b\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const reset = () => {
  git('reset', '-q', '--hard');
  git('clean', '-qfd');
};

describe('GitService stage and unstage', () => {
  it('stages and unstages the files named, and only those', async () => {
    write('a.txt', 'a2\n');
    write('b.txt', 'b2\n');
    try {
      await GitService.stageFiles(repo, ['a.txt']);
      expect(status()).toEqual(['M  a.txt', ' M b.txt']);
      await GitService.unstageFiles(repo, ['a.txt']);
      expect(status()).toEqual([' M a.txt', ' M b.txt']);
    } finally {
      reset();
    }
  });

  it('stages and unstages every change, untracked files included', async () => {
    write('a.txt', 'a2\n');
    write('new.txt', 'n\n');
    try {
      await GitService.stageAll(repo);
      expect(status()).toEqual(['M  a.txt', 'A  new.txt']);
      await GitService.unstageAll(repo);
      expect(status()).toEqual([' M a.txt', '?? new.txt']);
    } finally {
      reset();
    }
  });
});

describe('GitService.discardFiles', () => {
  it('restores tracked files from HEAD and deletes untracked ones, leaving the rest', async () => {
    write('a.txt', 'a2\n');
    write('b.txt', 'b2\n');
    write('odd name.txt', 'x\n');
    git('add', 'b.txt');
    try {
      await GitService.discardFiles(repo, ['a.txt', 'b.txt', 'odd name.txt']);
      expect(status()).toEqual([]);
      expect(read('a.txt')).toBe('a\n');
      expect(read('b.txt')).toBe('b\n');
      expect(fs.existsSync(path.join(repo, 'odd name.txt'))).toBe(false);
    } finally {
      reset();
    }
  });

  it('discards nothing for an empty list', async () => {
    write('a.txt', 'a2\n');
    try {
      await GitService.discardFiles(repo, []);
      expect(status()).toEqual([' M a.txt']);
    } finally {
      reset();
    }
  });
});

describe('GitService.addToGitignore', () => {
  it('creates the root .gitignore, appends on a new line, and never twice', async () => {
    try {
      await GitService.addToGitignore(repo, 'dist/');
      expect(read('.gitignore')).toBe('dist/\n');
      write('.gitignore', 'dist/\nlogs');
      await GitService.addToGitignore(repo, 'tmp/');
      await GitService.addToGitignore(repo, 'dist/');
      expect(read('.gitignore')).toBe('dist/\nlogs\ntmp/\n');
    } finally {
      reset();
    }
  });
});

describe('GitService.ensureExcluded', () => {
  it("adds an entry to the repo's info/exclude once, from a linked worktree too", async () => {
    const wt = path.join(root, 'wt');
    git('worktree', 'add', '-q', '-b', 'side', wt);
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    try {
      await GitService.ensureExcluded(wt, '.dash-scratch/');
      await GitService.ensureExcluded(repo, '.dash-scratch/');
      expect(fs.readFileSync(exclude, 'utf8').match(/^\.dash-scratch\/$/gm)).toHaveLength(1);
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  it('throws outside a repository', async () => {
    await expect(GitService.ensureExcluded(root, 'x')).rejects.toThrow();
  });
});
