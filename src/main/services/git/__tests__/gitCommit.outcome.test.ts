import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitClose } from '@shared/git';
import { gitHost } from '../GitHost';
import { streamGitCommit } from '../gitCommit';

/* What a commit run says it did, against real git and real hooks. */

let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (file: string, body: string) => fs.writeFileSync(path.join(repo, file), body);
const hook = (name: string, body: string) =>
  fs.writeFileSync(path.join(repo, '.git', 'hooks', name), `#!/bin/sh\n${body}\n`, {
    mode: 0o755,
  });
const commits = () => git('rev-list', '--all', '--count').trim();

/** Commit, with `during` run once the commit is under way; resolves with how it closed. */
const commit = (during?: (cancel: () => void) => Promise<void>) =>
  new Promise<CommitClose>((resolve, reject) => {
    streamGitCommit(repo, 'msg', {}, () => {}, resolve)
      .then(({ cancel }) => during?.(cancel))
      .catch(reject);
  });

/** Cancels while the hook waits, then lets it go: off Windows it outlives git and holds its pipes. */
const cancelInHook = async (cancel: () => void) => {
  await vi.waitFor(() => expect(fs.existsSync(path.join(repo, 'in-hook'))).toBe(true), 5000);
  cancel();
  write('release', '');
};
const WAITS = ': > in-hook; while [ ! -e release ]; do sleep 0.05; done';

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-commit-outcome-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  git('config', 'core.autocrlf', 'false');
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
  write('whole.txt', 'one\n');
  write('partly.txt', 'one\n');
  git('add', '.');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(repo, { recursive: true, force: true });
});

/** Stands `answer` in for each git read `match` picks; the rest reach git. */
const intercept = (match: (args: string[]) => boolean, answer: () => Promise<void>) => {
  const exec = gitHost.exec.bind(gitHost);
  vi.spyOn(gitHost, 'exec').mockImplementation(async (args, options) => {
    if (match(args)) await answer();
    return exec(args, options);
  });
};
const refuse = () => Promise.reject(new Error('stdout maxBuffer length exceeded'));

describe('a cancelled commit', () => {
  it("was made when the cancel lands in the post-commit hook, a repository's first one too", async () => {
    hook('post-commit', WAITS);
    expect(await commit(cancelInHook)).toMatchObject({ cancelled: true, committed: true });
    expect(commits()).toBe('1');

    fs.rmSync(path.join(repo, 'in-hook'));
    fs.rmSync(path.join(repo, 'release'));
    write('whole.txt', 'two\n');
    git('add', 'whole.txt');
    expect(await commit(cancelInHook)).toMatchObject({ cancelled: true, committed: true });
    expect(commits()).toBe('2');
  });

  it('was not made when the cancel lands in the pre-commit hook', async () => {
    hook('pre-commit', WAITS);
    expect(await commit(cancelInHook)).toMatchObject({ cancelled: true, committed: false });
    expect(commits()).toBe('0');
  });

  it('was made though its file list is too long to read', async () => {
    intercept((args) => args.includes('status'), refuse);
    hook('post-commit', WAITS);
    expect(await commit(cancelInHook)).toMatchObject({ cancelled: true, committed: true });
  });

  it('is not said to be made or not when git cannot be read', async () => {
    intercept(() => true, refuse);
    hook('post-commit', WAITS);
    expect(await commit(cancelInHook)).toMatchObject({ cancelled: true, committed: null });
  });
});

it('a branch switched under a failed commit is not the commit', async () => {
  git('commit', '-q', '-m', 'base');
  git('branch', 'other');
  git('commit', '-q', '--allow-empty', '-m', 'second');
  write('whole.txt', 'two\n');
  git('add', '.');
  hook('pre-commit', 'git symbolic-ref HEAD refs/heads/other; exit 1');
  expect(await commit()).toMatchObject({ exitCode: 1, committed: false });
});

describe("a failed commit's hook fixes", () => {
  beforeEach(() => {
    git('commit', '-q', '-m', 'base');
    write('whole.txt', 'two\n');
    write('partly.txt', 'two\n');
    git('add', '.');
    write('partly.txt', 'two\nleft out\n');
  });

  it('are the files it rewrote, not one the person had staged only in part', async () => {
    hook('pre-commit', 'echo fixed >> whole.txt; exit 1');
    expect(await commit()).toMatchObject({ committed: false, hookFixes: ['whole.txt'] });
  });

  it('survive a cancel that comes while they are being read', async () => {
    hook('pre-commit', 'echo fixed >> whole.txt; : > hook-ran; exit 1');
    let reading = false;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    intercept(
      (args) => args.includes('status') && fs.existsSync(path.join(repo, 'hook-ran')),
      () => {
        reading = true;
        return held;
      },
    );
    const closed = await commit(async (cancel) => {
      await vi.waitFor(() => expect(reading).toBe(true), 5000);
      cancel();
      release();
    });
    expect(closed).toMatchObject({ exitCode: 1, cancelled: false, hookFixes: ['whole.txt'] });
  });

  it('leave out a file staged in part that the hook rewrote too: staging it takes what was left out', async () => {
    hook('pre-commit', 'echo fixed >> whole.txt; echo fixed >> partly.txt; exit 1');
    expect(await commit()).toMatchObject({ hookFixes: ['whole.txt'] });
  });
});
