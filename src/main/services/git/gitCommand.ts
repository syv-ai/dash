import { gitHost } from './GitHost';
import { NotAGitRepoError, withinGitRepo } from './gitPresence';
import { gitStderr } from './gitStderr';
import { GIT_LOCAL_TIMEOUT_MS } from './localCommits';
import { IpcError } from '@main/utils/errors';

// How the git package runs git in a repository: reads that leave the index
// alone, and writes whose failure the person reads.

const MAX_DIFF_SIZE = 1024 * 1024; // 1MB max diff output

/** Run git in `cwd`; a folder in no repository throws `NotAGitRepoError` with nothing spawned. */
export async function git(
  cwd: string,
  args: string[],
  timeout = GIT_LOCAL_TIMEOUT_MS,
): Promise<string> {
  if (!withinGitRepo(cwd)) throw new NotAGitRepoError(cwd);
  const { stdout } = await gitHost.exec(args, {
    cwd,
    maxBuffer: MAX_DIFF_SIZE * 2,
    timeout,
  });
  return stdout;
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

/** Wrap a translated message around the original error, preserving stderr/stack. */
export function wrapGitError(message: string, cause: unknown): Error {
  const err = new Error(message);
  // ES2022 has Error.cause built-in, but we target ES2020 — assign manually.
  (err as Error & { cause?: unknown }).cause = cause;
  return err;
}

/**
 * Run a git write whose failure the person reads (a stage, a discard): it
 * throws with git's own reason ("Unable to create '…/index.lock': File
 * exists."), not the command line execFile leads with. Another git holding
 * the index is expected, not a fault: an `IpcError` (`BUSY`), which
 * `handle` answers without reporting it.
 */
export async function gitWrite(cwd: string, args: string[]): Promise<void> {
  try {
    await git(cwd, args);
  } catch (error) {
    const reason = gitStderr(error)
      .split('\n')
      .map((line) => /^(?:fatal|error): (.+)/.exec(line)?.[1])
      .find(Boolean);
    if (reason && /index\.lock'?: File exists/.test(reason)) throw new IpcError(reason, 'BUSY');
    throw reason ? wrapGitError(reason, error) : error;
  }
}
