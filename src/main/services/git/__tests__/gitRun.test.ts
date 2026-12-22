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
  gitReplyOutput(structuredClone(await runGitRequest(request(cwd, args))));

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
      gitReplyOutput({ stdout: '', stderr: 'warning: LF will be replaced by CRLF\n', failure }),
    ).toThrow('stdout maxBuffer length exceeded');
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
