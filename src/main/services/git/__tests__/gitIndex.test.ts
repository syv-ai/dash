import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  addToGitignore,
  discardFiles,
  stageAllChanges,
  stageFiles,
  unstageAllChanges,
  unstageFiles,
} from '../gitIndex';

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

afterAll(() => removeDir(root));

const reset = () => {
  git('reset', '-q', '--hard');
  git('clean', '-qfd');
};

describe('stage and unstage', () => {
  it('stages and unstages the files named, and only those', async () => {
    write('a.txt', 'a2\n');
    write('b.txt', 'b2\n');
    try {
      await stageFiles(repo, ['a.txt']);
      expect(status()).toEqual(['M  a.txt', ' M b.txt']);
      await unstageFiles(repo, ['a.txt']);
      expect(status()).toEqual([' M a.txt', ' M b.txt']);
    } finally {
      reset();
    }
  });

  it('stages and unstages every change, untracked files included', async () => {
    write('a.txt', 'a2\n');
    write('new.txt', 'n\n');
    try {
      await stageAllChanges(repo);
      expect(status()).toEqual(['M  a.txt', 'A  new.txt']);
      await unstageAllChanges(repo);
      expect(status()).toEqual([' M a.txt', '?? new.txt']);
    } finally {
      reset();
    }
  });

  it("fails with git's reason alone, as a git failure telemetry withholds the words of", async () => {
    await expect(stageFiles(repo, ['nope.txt'])).rejects.toMatchObject({
      name: 'CommandError',
      message: "pathspec 'nope.txt' did not match any files",
    });
  });

  it.skipIf(windowsLacks('the pid of git in its filter: $PPID is 1'))(
    "doesn't take what a stopped git had printed for its reason",
    async () => {
      git('config', 'filter.stops.clean', "echo 'error: half way' >&2; kill -9 $PPID");
      write('.gitattributes', 'a.txt filter=stops\n');
      write('a.txt', 'a2\n');
      try {
        await expect(stageFiles(repo, ['a.txt'])).rejects.toThrow(
          /^git add was stopped \(SIGKILL\)$/,
        );
      } finally {
        fs.rmSync(path.join(repo, '.git', 'index.lock'), { force: true });
        fs.rmSync(path.join(repo, '.gitattributes'));
        reset();
      }
    },
  );
});

describe('discardFiles', () => {
  it('restores tracked files from HEAD and deletes untracked ones, leaving the rest', async () => {
    write('a.txt', 'a2\n');
    write('b.txt', 'b2\n');
    write('odd name.txt', 'x\n');
    git('add', 'b.txt');
    try {
      await discardFiles(repo, ['a.txt', 'b.txt', 'odd name.txt']);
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
      await discardFiles(repo, []);
      expect(status()).toEqual([' M a.txt']);
    } finally {
      reset();
    }
  });
});

describe('addToGitignore', () => {
  it('creates the root .gitignore, appends on a new line, and never twice', async () => {
    try {
      await addToGitignore(repo, 'dist/');
      expect(read('.gitignore')).toBe('dist/\n');
      write('.gitignore', 'dist/\nlogs');
      await addToGitignore(repo, 'tmp/');
      await addToGitignore(repo, 'dist/');
      expect(read('.gitignore')).toBe('dist/\nlogs\ntmp/\n');
    } finally {
      reset();
    }
  });
});
