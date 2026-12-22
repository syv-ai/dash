import { gitHost } from './GitHost';
import { NotAGitRepoError, withinGitRepo } from './gitPresence';
import { gitStderr, gitWords } from './gitStderr';
import { CommandError, IpcError } from '@main/utils/errors';

// How the git package runs git: on the git host, in a repository or not,
// reads that leave the index alone, and writes whose failure the person reads.

/** A local git read or ref write. */
export const GIT_LOCAL_TIMEOUT_MS = 15_000;
/** A push runs the repository's pre-push hooks, which can take a while. */
export const GIT_PUSH_TIMEOUT_MS = 10 * 60_000;

/** Runs git in `cwd` and returns stdout; rejects on a non-zero exit. */
export type RunGit = (cwd: string, args: string[], timeoutMs: number) => Promise<string>;

async function exec(
  cwd: string,
  args: string[],
  options: { timeout: number; maxBuffer: number },
): Promise<string> {
  return (await gitHost.exec(args, { cwd, ...options })).stdout;
}

/** Run git in `cwd`, a repository or not (a clone's parent, a fetch into a fresh worktree). */
export const runGit: RunGit = (cwd, args, timeout) =>
  exec(cwd, args, { timeout, maxBuffer: 16 * 1024 * 1024 });

/** Run git in `cwd`; a folder in no repository throws `NotAGitRepoError` with nothing spawned. */
export async function git(
  cwd: string,
  args: string[],
  timeout = GIT_LOCAL_TIMEOUT_MS,
): Promise<string> {
  if (!withinGitRepo(cwd)) throw new NotAGitRepoError(cwd);
  return exec(cwd, args, { timeout, maxBuffer: 2 * 1024 * 1024 });
}

/**
 * `git` for a read of the working tree (status, diff) that leaves the index
 * alone. Plain, `git status` and `git diff` write the index's refreshed stats
 * back under index.lock, and a stage or unstage in that moment fails
 * ("index.lock exists"); `git diff` ignores --no-optional-locks (git 2.15+),
 * hence its own switch. A file whose stat alone changed then counts as
 * changed: `--numstat` reads its content and prints nothing for it, but
 * `--name-*` or `--raw` here would list it. Only for reads: git passes both settings on to
 * hooks (GIT_OPTIONAL_LOCKS, GIT_CONFIG_PARAMETERS), so a write's would run
 * under them.
 */
export function gitRead(cwd: string, args: string[]): Promise<string> {
  return git(cwd, ['--no-optional-locks', '-c', 'diff.autoRefreshIndex=false', ...args]);
}

/** A git failure in other words, the original as its `cause`: still a `CommandError`, whose words telemetry withholds. */
export function wrapGitError(message: string, cause: unknown): Error {
  const err = new CommandError(message);
  // ES2022 has Error.cause built-in, but we target ES2020 — assign manually.
  (err as Error & { cause?: unknown }).cause = cause;
  return err;
}

/**
 * Run a git write whose failure the person reads (a stage, a discard): it
 * throws with git's reason alone ("Unable to create '…/index.lock': File
 * exists."), without the advice git prints under it. Another git holding
 * the index is expected, not a fault: an `IpcError` (`BUSY`), which
 * `handle` answers without reporting it.
 */
export async function gitWrite(cwd: string, args: string[]): Promise<void> {
  try {
    await git(cwd, args);
  } catch (error) {
    // Git gave no reason: it was stopped, or never ran.
    if (!(error instanceof CommandError)) throw error;
    const reason = gitWords(gitStderr(error)).reason?.replace(/^(fatal|error): /, '');
    if (reason && /index\.lock'?: File exists/.test(reason)) throw new IpcError(reason, 'BUSY');
    throw reason ? wrapGitError(reason, error) : error;
  }
}
