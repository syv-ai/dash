import { execFile, type ChildProcess } from 'child_process';
// Relative: the git host process (gitHostProcess.ts) runs this file, and main's
// path aliases are installed only in main.
// eslint-disable-next-line imports/through-alias
import { killTree } from '../../utils/killTree';
// eslint-disable-next-line imports/through-alias
import { latestPerKey } from '../../utils/latestPerKey';

/** One git run: what `execFile` takes, as plain data that crosses to the git host. */
export interface GitRequest {
  args: string[];
  cwd: string;
  timeout: number;
  maxBuffer: number;
  env: NodeJS.ProcessEnv;
  /** Runs one at a time: a new run on the lane kills the one still going (a search typed on). */
  lane?: string;
}

/** What a failed run's `execFile` error carries beyond its output. */
interface GitFailure {
  message: string;
  code?: number | string | null;
  signal?: NodeJS.Signals | null;
  killed?: boolean;
  /** A newer run on its lane killed it. */
  superseded?: boolean;
}

/** A git run's output, and its failure when it had one. */
export interface GitReply {
  stdout: string;
  stderr: string;
  failure?: GitFailure;
}

const superseded = new WeakSet<ChildProcess>();
/** Each lane's run still going, in whichever process runs git. */
const lanes = latestPerKey<ChildProcess>((child) => {
  superseded.add(child);
  // Git for Windows runs through a launcher: ending it alone would leave git searching.
  killTree(child);
});

/** Run git as `request` says; never rejects, as a failure is part of the reply. */
export function runGitRequest(request: GitRequest): Promise<GitReply> {
  const { args, cwd, timeout, maxBuffer, env, lane } = request;
  return new Promise((resolve) => {
    const child = execFile(
      'git',
      args,
      { cwd, timeout, maxBuffer, env },
      (error, stdout, stderr) => {
        if (lane !== undefined) lanes.done(lane, child);
        if (!error) return resolve({ stdout, stderr });
        const { message, code, signal, killed } = error;
        const failure: GitFailure = { message, code, signal, killed };
        if (superseded.has(child)) failure.superseded = true;
        resolve({ stdout, stderr, failure });
      },
    );
    if (lane !== undefined) lanes.start(lane, child);
  });
}

/**
 * The reply's output, or the error `execFile` would have rejected with: its
 * callers read the exit `code`, `stderr` and `message`.
 */
export function gitReplyOutput(reply: GitReply): { stdout: string; stderr: string } {
  const { stdout, stderr, failure } = reply;
  if (!failure) return { stdout, stderr };
  throw Object.assign(new Error(failure.message), failure, { stdout, stderr });
}
