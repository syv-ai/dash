import { execFile } from 'child_process';

/** One git run: what `execFile` takes, as plain data that crosses to the git host. */
export interface GitRequest {
  args: string[];
  cwd: string;
  timeout: number;
  maxBuffer: number;
  env: NodeJS.ProcessEnv;
}

/** What a failed run's `execFile` error carries beyond its output. */
interface GitFailure {
  message: string;
  code?: number | string | null;
  signal?: NodeJS.Signals | null;
  killed?: boolean;
}

/** A git run's output, and its failure when it had one. */
export interface GitReply {
  stdout: string;
  stderr: string;
  failure?: GitFailure;
}

/** Run git as `request` says; never rejects, as a failure is part of the reply. */
export function runGitRequest(request: GitRequest): Promise<GitReply> {
  const { args, cwd, timeout, maxBuffer, env } = request;
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout, maxBuffer, env }, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout, stderr });
      const { message, code, signal, killed } = error;
      resolve({ stdout, stderr, failure: { message, code, signal, killed } });
    });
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
