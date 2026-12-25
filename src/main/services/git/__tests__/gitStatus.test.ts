import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { setFaultSink } from '@shared/caught';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { streamGitCommit } from '../gitCommit';
import { stageFiles, unstageFiles } from '../gitIndex';
import { getGitStatus } from '../gitStatus';

/** Real git: a clone one commit ahead of its upstream and one behind it. */
let root: string;
let clone: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const write = (file: string, body: string) => fs.writeFileSync(path.join(clone, file), body);
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}\n`).join('');
const fileIn = async (cwd: string, p: string, staged: boolean) =>
  (await getGitStatus(cwd)).files.find((f) => f.path === p && f.staged === staged);

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-status-'));
  const remote = path.join(root, 'remote');
  clone = path.join(root, 'clone');
  fs.mkdirSync(remote);
  git(remote, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(remote, 'a.txt'), lines(3));
  git(remote, 'add', 'a.txt');
  git(remote, 'commit', '-q', '-m', 'base');
  git(root, 'clone', '-q', remote, clone);
  // streamGitCommit's commits carry no `-c` identity, and a fresh machine (a CI
  // runner) has none in its global config.
  git(clone, 'config', 'user.name', 't');
  git(clone, 'config', 'user.email', 't@t');
  git(remote, 'commit', '-q', '--allow-empty', '-m', 'upstream only');
  git(clone, 'fetch', '-q');
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'local');
});

afterAll(async () => {
  await removeDir(root);
});

describe('getGitStatus', () => {
  it('reads the branch, HEAD, upstream and ahead/behind from one status', async () => {
    expect(await getGitStatus(clone)).toEqual({
      branch: 'main',
      headSha: git(clone, 'rev-parse', 'HEAD'),
      hasUpstream: true,
      upstream: { remote: 'origin', branch: 'main' },
      ahead: 1,
      behind: 1,
      files: [],
    });
  });

  it('recounts a changed file whose status stays the same', async () => {
    write('a.txt', lines(5));
    expect(await fileIn(clone, 'a.txt', false)).toMatchObject({ additions: 2, deletions: 0 });
    write('a.txt', lines(9));
    expect(await fileIn(clone, 'a.txt', false)).toMatchObject({ additions: 6, deletions: 0 });
  });

  it('counts staged changes apart from the worktree ones', async () => {
    git(clone, 'add', 'a.txt');
    write('a.txt', lines(2));
    const status = await getGitStatus(clone);
    expect(status.files.find((f) => f.staged)).toMatchObject({ additions: 6, deletions: 0 });
    expect(status.files.find((f) => !f.staged)).toMatchObject({ additions: 0, deletions: 7 });
    git(clone, 'reset', '-q', '--hard');
  });

  it('counts an untracked file again when it grows', async () => {
    write('new.txt', lines(4));
    expect(await fileIn(clone, 'new.txt', false)).toMatchObject({
      status: 'untracked',
      additions: 4,
    });
    write('new.txt', lines(7));
    expect(await fileIn(clone, 'new.txt', false)).toMatchObject({ additions: 7 });
    fs.rmSync(path.join(clone, 'new.txt'));
  });

  // Windows lets only an administrator make a symlink.
  it.skipIf(process.platform === 'win32')(
    'lists a link that leads back to itself, and reports no fault',
    async () => {
      const sink = vi.fn();
      setFaultSink(sink);
      fs.symlinkSync('loop', path.join(clone, 'loop'));
      expect(await fileIn(clone, 'loop', false)).toMatchObject({ status: 'untracked' });
      expect(sink).not.toHaveBeenCalled();
      setFaultSink(null);
      fs.rmSync(path.join(clone, 'loop'));
    },
  );

  it('leaves the index alone, so a stage beside it never meets index.lock', async () => {
    // A touched file's stale stat is what a plain `git status` writes back.
    const index = path.join(clone, '.git', 'index');
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(clone, 'a.txt'), later, later);
    const before = fs.readFileSync(index);
    await getGitStatus(clone);
    expect(fs.readFileSync(index).equals(before)).toBe(true);
  });

  it('reads a linked worktree, whose branch tracks nothing', async () => {
    const wt = path.join(root, 'wt');
    git(clone, 'worktree', 'add', '-q', '-b', 'side', wt);
    expect(await getGitStatus(wt)).toMatchObject({
      branch: 'side',
      hasUpstream: false,
      upstream: null,
      ahead: 0,
      behind: 0,
    });
  });

  it('has no branch or upstream on a detached HEAD', async () => {
    git(clone, 'checkout', '-q', '--detach');
    expect(await getGitStatus(clone)).toMatchObject({
      branch: null,
      headSha: git(clone, 'rev-parse', 'HEAD'),
      hasUpstream: false,
      upstream: null,
    });
    git(clone, 'checkout', '-q', 'main');
  });

  it('is empty outside a repository', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-plain-'));
    expect(await getGitStatus(plain)).toEqual({
      branch: null,
      headSha: null,
      hasUpstream: false,
      upstream: null,
      ahead: 0,
      behind: 0,
      files: [],
    });
    await removeDir(plain);
  });
});

describe('stageFiles', () => {
  it("fails with git's reason when the index is locked", async () => {
    write('a.txt', lines(4));
    const lock = path.join(clone, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    try {
      // An IpcError: expected contention, which `handle` doesn't report.
      await expect(stageFiles(clone, ['a.txt'])).rejects.toMatchObject({
        name: 'IpcError',
        code: 'BUSY',
        message: expect.stringMatching(/^Unable to create '.*index\.lock': File exists\.$/),
      });
    } finally {
      fs.rmSync(lock);
      git(clone, 'checkout', '--', 'a.txt');
    }
  });
});

describe('an empty file list is no file, never all', () => {
  it('unstageFiles with none leaves a staged file staged', async () => {
    write('a.txt', lines(4));
    git(clone, 'add', 'a.txt');
    try {
      await unstageFiles(clone, []);
      expect(await fileIn(clone, 'a.txt', true)).toBeDefined();
    } finally {
      git(clone, 'reset', '-q', '--hard');
    }
  });

  it('stageFiles with none leaves a modified file unstaged', async () => {
    write('a.txt', lines(4));
    try {
      await stageFiles(clone, []);
      expect(await fileIn(clone, 'a.txt', true)).toBeUndefined();
      expect(await fileIn(clone, 'a.txt', false)).toBeDefined();
    } finally {
      git(clone, 'reset', '-q', '--hard');
    }
  });
});

describe('streamGitCommit', () => {
  it("runs the repo's hooks without the reads' lock and refresh settings", async () => {
    const seen = path.join(root, 'hook-env');
    const hook = path.join(clone, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(
      hook,
      `#!/bin/sh\nprintf '%s|%s' "$GIT_OPTIONAL_LOCKS" "$GIT_CONFIG_PARAMETERS" > '${seen}'\n`,
      { mode: 0o755 },
    );
    try {
      await getGitStatus(clone);
      const exit = await new Promise<number | null>(
        (resolve) =>
          void streamGitCommit(
            clone,
            'hooked',
            { allowEmpty: true },
            () => {},
            ({ exitCode }) => resolve(exitCode),
          ),
      );
      expect(exit).toBe(0);
      expect(fs.readFileSync(seen, 'utf8')).toBe('|');
    } finally {
      fs.rmSync(hook);
    }
  });
});
