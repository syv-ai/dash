import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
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

/** Commits, and cancels while the hook waits; what a cancel left of the hook then goes too. */
const cancelledInHook = () =>
  commit(async (cancel) => {
    await vi.waitFor(() => expect(fs.existsSync(path.join(repo, 'in-hook'))).toBe(true), 5000);
    cancel();
  }).finally(() => write('release', ''));
const WAITS = ': > in-hook; while [ ! -e release ]; do sleep 0.05; done';

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-commit-outcome-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
  write('whole.txt', 'one\n');
  write('partly.txt', 'one\n');
  git('add', '.');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await removeDir(repo);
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
    expect(await cancelledInHook()).toMatchObject({ cancelled: true, committed: true });
    expect(commits()).toBe('1');

    fs.rmSync(path.join(repo, 'in-hook'));
    fs.rmSync(path.join(repo, 'release'));
    write('whole.txt', 'two\n');
    git('add', 'whole.txt');
    expect(await cancelledInHook()).toMatchObject({ cancelled: true, committed: true });
    expect(commits()).toBe('2');
  });

  it('was not made when the cancel lands in the pre-commit hook', async () => {
    hook('pre-commit', WAITS);
    expect(await cancelledInHook()).toMatchObject({ cancelled: true, committed: false });
    expect(commits()).toBe('0');
  });

  it('was made though its file list is too long to read', async () => {
    intercept((args) => args.includes('status'), refuse);
    hook('post-commit', WAITS);
    expect(await cancelledInHook()).toMatchObject({ cancelled: true, committed: true });
  });

  it('is not said to be made or not when git cannot be read', async () => {
    intercept(() => true, refuse);
    hook('post-commit', WAITS);
    expect(await cancelledInHook()).toMatchObject({ cancelled: true, committed: null });
  });
});

// These send a ^C, or read a pid or a parent as sh names it; Git Bash's sh on Windows has
// neither. What a cancel does there is killTree's and endGroup's own tests.
describe.skipIf(windowsLacks('a ^C for a hook, and its pid as sh names it'))('a cancel', () => {
  /** The hook writes the pid of what it started here. */
  const pid = () => Number(fs.readFileSync(path.join(repo, 'child-pid'), 'utf8'));
  const runs = () => {
    try {
      return process.kill(pid(), 0);
    } catch {
      return false;
    }
  };
  const cancelOnceStarted = async (cancel: () => void) => {
    await vi.waitFor(() => expect(pid()).toBeGreaterThan(0), 5000);
    cancel();
  };

  it('ends the hook and what the hook started, and leaves no index lock', async () => {
    hook('pre-commit', "sh -c 'echo $$ > child-pid; while :; do sleep 0.05; done'; true");
    expect(await commit(cancelOnceStarted)).toMatchObject({ cancelled: true, committed: false });
    expect(runs()).toBe(false);
    expect(fs.existsSync(path.join(repo, '.git', 'index.lock'))).toBe(false);
  });

  it('ends what the hook runs in the background, which ignores a ^C', async () => {
    hook('pre-commit', 'sleep 60 & echo $! > child-pid; wait');
    expect(await commit(cancelOnceStarted)).toMatchObject({ cancelled: true, committed: false });
    expect(runs()).toBe(false);
  }, 15_000);

  it('lets a hook put back the edits it had set aside, as a ^C does', async () => {
    hook(
      'pre-commit',
      "trap 'sleep 0.3; echo back > set-aside; exit 1' INT; echo $$ > child-pid; while :; do sleep 0.05; done",
    );
    await commit(cancelOnceStarted);
    expect(fs.readFileSync(path.join(repo, 'set-aside'), 'utf8')).toBe('back\n');
  });

  it('leaves a daemon the hook started in a session of its own, and does not wait for it', async () => {
    const daemon = `require('child_process').spawn('sleep', ['60'], { detached: true, stdio: 'inherit' })`;
    fs.writeFileSync(
      path.join(repo, 'daemon.cjs'),
      `const d = ${daemon}; d.unref(); require('fs').writeFileSync('child-pid', String(d.pid));`,
    );
    hook(
      'pre-commit',
      `ELECTRON_RUN_AS_NODE=1 '${process.execPath}' daemon.cjs; while :; do sleep 0.05; done`,
    );
    try {
      expect(await commit(cancelOnceStarted)).toMatchObject({ cancelled: true });
      expect(runs()).toBe(true);
    } finally {
      process.kill(pid());
    }
    // A ^C that lands while node is ending is lost on the shell, which the SIGTERM then ends.
  }, 15_000);

  it('stops waiting for what a hook left running, once the commit is made', async () => {
    // Git is the hook's parent; it can be signalled until Dash has read its exit.
    hook(
      'post-commit',
      '(while kill -0 $PPID; do sleep 0.05; done; : > git-ended; exec sleep 60) 2>/dev/null & echo $! > child-pid',
    );
    const closed = await commit(async (cancel) => {
      await vi.waitFor(() => expect(fs.existsSync(path.join(repo, 'git-ended'))).toBe(true), 5000);
      cancel();
    });
    const left = runs();
    process.kill(pid());
    expect(closed).toMatchObject({ exitCode: 0, cancelled: false, committed: true });
    expect(left).toBe(true);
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
