import { execFile, type ChildProcess } from 'child_process';
// Relative: the git host process (gitHostProcess.ts) runs this file, and main's
// path aliases are installed only in main.
// eslint-disable-next-line imports/through-alias
import { killTree } from '../../utils/killTree';
// eslint-disable-next-line imports/through-alias
import { latestPerKey } from '../../utils/latestPerKey';
// eslint-disable-next-line imports/through-alias
import { CommandError } from '../../utils/errors';
import { gitWords } from './gitStderr';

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
  /** The command line, which a logged error shows. */
  cmd?: string;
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
        const { message, cmd, code, signal, killed } = error;
        const failure: GitFailure = { message, cmd, code, signal, killed };
        if (superseded.has(child)) failure.superseded = true;
        resolve({ stdout, stderr, failure });
      },
    );
    if (lane !== undefined) lanes.start(lane, child);
  });
}

/** The git command in `args`, past the options before it (`-c <setting>` takes the next word). */
const subcommand = (args: readonly string[]): string =>
  `git ${args.find((arg, i) => !arg.startsWith('-') && args[i - 1] !== '-c') ?? ''}`.trim();

/** The error for a failed run of `args`, its message for a person to read. */
function failureError(args: readonly string[], stderr: string, failure: GitFailure): Error {
  const { message, code, signal, killed } = failure;
  // Node's own failure: git never started, or printed too much.
  if (typeof code === 'string') return new Error(message);
  // Whatever a stopped git had printed is progress, not why it stopped.
  if (killed) return new Error(`${subcommand(args)} took too long, so Dash stopped it`);
  if (signal) return new Error(`${subcommand(args)} was stopped (${signal})`);
  const { text, reason } = gitWords(stderr);
  const failed = `${subcommand(args)} failed (exit ${code})`;
  if (!text) return new Error(failed);
  return new CommandError(reason ? text : `${failed}: ${text}`);
}

/**
 * The output of a run of `args`, or a thrown error with what `execFile`'s
 * carries (`cmd`, `code`, `stderr`…), its message git's own words where it said why.
 */
export function gitReplyOutput(
  reply: GitReply,
  args: readonly string[],
): { stdout: string; stderr: string } {
  const { stdout, stderr, failure } = reply;
  if (!failure) return { stdout, stderr };
  const { cmd, code, signal, killed } = failure;
  const facts = { cmd, code, signal, killed, stdout, stderr };
  throw Object.assign(failureError(args, stderr, failure), facts);
}
