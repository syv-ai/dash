import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitReplyOutput, runGitRequest, type GitRequest } from '../gitRun';

let repo: string;
let plain: string;

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-run-repo-'));
  plain = fs.mkdtempSync(path.join(os.tmpdir(), 'git-run-plain-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(plain, { recursive: true, force: true });
});

const request = (cwd: string, args: string[]): GitRequest => ({
  args,
  cwd,
  timeout: 5000,
  maxBuffer: 1024 * 1024,
  env: process.env,
});

// The git host posts each reply across a process, so only what survives a
// structured clone reaches the caller.
const crossed = async (cwd: string, args: string[]) =>
  gitReplyOutput(structuredClone(await runGitRequest(request(cwd, args))), args);

describe('a git run crossing to the git host and back', () => {
  it("answers git's output", async () => {
    expect((await crossed(repo, ['rev-parse', '--is-inside-work-tree'])).stdout).toBe('true\n');
  });

  it("fails in git's own words, with the exit code and stderr, the command line kept for the logs", async () => {
    const failure = await crossed(plain, ['status']).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    // Telemetry withholds git's words by this name.
    expect(failure).toMatchObject({ name: 'CommandError', code: 128, killed: false });
    const { message, stderr, cmd } = failure as { message: string; stderr: string; cmd: string };
    expect(message).toMatch(/^fatal: not a git repository/);
    expect(message).toBe(stderr.trim());
    expect(cmd).toBe('git status');
  });

  it('says which git failed when it said nothing, with the exit code callers branch on', async () => {
    const failure = await crossed(repo, [
      'rev-parse',
      '--verify',
      '--quiet',
      'nope^{commit}',
    ]).catch((e: unknown) => e);
    expect(failure).toMatchObject({
      code: 1,
      stderr: '',
      message: 'git rev-parse failed (exit 1)',
      cmd: expect.stringContaining('git rev-parse --verify'),
    });
  });

  it("keeps Node's reason when the failure is Node's, whatever git had printed", () => {
    const failure = { message: 'stdout maxBuffer length exceeded', code: 'ERR_MAXBUFFER' };
    expect(() =>
      gitReplyOutput({ stdout: '', stderr: 'warning: LF will be replaced by CRLF\n', failure }, [
        'diff',
      ]),
    ).toThrow('stdout maxBuffer length exceeded');
  });

  it('says a git Dash stopped took too long, never the progress it had printed', async () => {
    // Waits for input that never comes, so the timeout ends it however slow the machine.
    const args = ['hash-object', '--stdin'];
    const reply = await runGitRequest({ ...request(repo, args), timeout: 50 });
    expect(() => gitReplyOutput({ ...reply, stderr: 'Preparing worktree\n' }, args)).toThrow(
      /^git hash-object took too long, so Dash stopped it$/,
    );
  });

  it('says a git something else killed was stopped', () => {
    const failure = { message: 'Command failed: git gc', code: null, signal: 'SIGKILL' as const };
    expect(() => gitReplyOutput({ stdout: '', stderr: 'Counting\n', failure }, ['gc'])).toThrow(
      /^git gc was stopped \(SIGKILL\)$/,
    );
  });

  /** The message of a `git worktree add` that exits 128 having printed `lines`. */
  const said = (...lines: string[]) => {
    const failure = { message: 'Command failed: git worktree add', code: 128 };
    const reply = { stdout: '', stderr: `${lines.join('\n')}\n`, failure };
    try {
      gitReplyOutput(reply, ['worktree', 'add', '/wt']);
    } catch (error) {
      return (error as Error).message;
    }
    throw new Error('no failure');
  };

  it("keeps the cause a filter printed above git's own error, without git's progress", () => {
    const lfs = [
      'Error downloading object: a.bin (9f86d08): Smudge error: batch response: Authentication required: Authorization error',
      '',
      "error: external filter 'git-lfs filter-process' failed",
      'fatal: a.bin: smudge filter lfs failed',
    ];
    expect(said("Preparing worktree (new branch 'x')", ...lfs)).toBe(lfs.join('\n'));
    expect(said("Preparing worktree (new branch 'x')", ...lfs, 'HEAD is now at 1f423a0 one')).toBe(
      lfs.join('\n'),
    );
  });

  it("keeps ssh's refusal above git's fatal line", () => {
    const denied = [
      'git@github.com: Permission denied (publickey).',
      'fatal: Could not read from remote repository.',
    ];
    expect(said(...denied)).toBe(denied.join('\n'));
  });

  it('leads with the failure when what a hook printed says no reason', () => {
    expect(said("Preparing worktree (new branch 'x')", 'lint: 3 problems')).toBe(
      'git worktree failed (exit 128): lint: 3 problems',
    );
  });

  it('says only that git failed after a silent hook that fails, not that it switched', async () => {
    const hooked = fs.mkdtempSync(path.join(os.tmpdir(), 'git-run-hook-'));
    try {
      const run = (...args: string[]) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
          cwd: hooked,
          stdio: 'ignore',
        });
      run('init', '-q');
      run('commit', '-q', '--allow-empty', '-m', 'one');
      run('branch', 'feature');
      fs.mkdirSync(path.join(hooked, '.git', 'hooks'), { recursive: true });
      fs.writeFileSync(path.join(hooked, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 1\n', {
        mode: 0o755,
      });
      await expect(crossed(hooked, ['checkout', 'feature'])).rejects.toThrow(
        /^git checkout failed \(exit 1\)$/,
      );
    } finally {
      fs.rmSync(hooked, { recursive: true, force: true });
    }
  });
});

describe('a lane', () => {
  // A hook-free command that waits for input: it runs until killed.
  const waiting = (lane: string) => ({
    ...request(repo, ['hash-object', '--stdin']),
    timeout: 5000,
    lane,
  });

  it('kills the run still going when the next starts, which answers superseded', async () => {
    const first = runGitRequest(waiting('search:files:x'));
    const second = runGitRequest({
      ...request(repo, ['rev-parse', '--is-inside-work-tree']),
      lane: 'search:files:x',
    });
    expect((await first).failure).toMatchObject({ superseded: true });
    expect((await second).stdout).toBe('true\n');
  });

  it('leaves a run on another lane, or on none, alone', async () => {
    const other = runGitRequest({
      ...request(repo, ['rev-parse', 'HEAD']),
      lane: 'search:files:y',
    });
    void runGitRequest({
      ...request(repo, ['rev-parse', '--is-inside-work-tree']),
      lane: 'search:files:z',
    });
    expect((await other).failure?.superseded).toBeUndefined();
  });
});
