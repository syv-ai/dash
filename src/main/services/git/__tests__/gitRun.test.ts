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
    expect(failure).toMatchObject({
      code: 128,
      killed: false,
      stderr: expect.stringContaining('not a git repository'),
      message: expect.stringMatching(/^fatal: not a git repository.*\S$/),
      cmd: 'git status',
    });
  });

  it("keeps a quiet failure's exit code, which callers branch on", async () => {
    const failure = await crossed(repo, [
      'rev-parse',
      '--verify',
      '--quiet',
      'nope^{commit}',
    ]).catch((e: unknown) => e);
    expect(failure).toMatchObject({
      code: 1,
      stderr: '',
      message: expect.stringContaining('Command failed: git rev-parse'),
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

  // A `git worktree add` or a checkout leads with progress; an alias prints the same on cue.
  const printing = (script: string) => ['-c', `alias.slow=!${script}`, 'slow'];

  it('says a git Dash stopped took too long, never the progress it had printed', async () => {
    const args = printing("echo 'Preparing worktree' >&2; exec sleep 5");
    const reply = await runGitRequest({ ...request(repo, args), timeout: 500 });
    expect(reply.stderr).toBe('Preparing worktree\n');
    expect(() => gitReplyOutput(reply, args)).toThrow(
      /^git slow took too long, so Dash stopped it$/,
    );
  });

  it('says a git something else killed was stopped', () => {
    const failure = { message: 'Command failed: git gc', code: null, signal: 'SIGKILL' as const };
    expect(() => gitReplyOutput({ stdout: '', stderr: 'Counting\n', failure }, ['gc'])).toThrow(
      /^git gc was stopped \(SIGKILL\)$/,
    );
  });

  it('starts at the line that says why, dropping progress before it and keeping what follows', async () => {
    const failure = crossed(
      repo,
      printing("printf 'Preparing worktree\\nerror: no space\\nfatal: gave up\\n' >&2; exit 128 #"),
    );
    await expect(failure).rejects.toThrow(/^error: no space\nfatal: gave up$/);
  });

  it('leads with the failure when no line says why, as after a silent hook that fails', async () => {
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
        /^git checkout failed \(exit 1\): Switched to branch 'feature'$/,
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
