import { spawn } from 'child_process';
import { git, GIT_PUSH_TIMEOUT_MS, gitRead, runGit } from './gitCommand';
import { gitEnv } from './gitEnv';
import { parseBranchHeaders, parsePorcelainV2Z } from './gitStatus';
import { pushUrl } from './localCommits';
import { createParser } from './preCommitParser';
import { RemoteError } from './remoteFailure';
import { killTree } from '@main/utils/killTree';
import type { CommitClose, HookEvent } from '@shared/git';

/** What a commit run changes in a checkout: HEAD, and which tracked files are staged and unstaged. */
interface Checkout {
  headSha: string | null;
  staged: string[];
  unstaged: Set<string>;
}

/** Null when git can't say. */
async function readCheckout(cwd: string): Promise<Checkout | null> {
  try {
    const raw = await gitRead(cwd, [
      'status',
      '--porcelain=v2',
      '--branch',
      '--no-ahead-behind',
      '-z',
      '--untracked-files=no',
    ]);
    const files = parsePorcelainV2Z(raw);
    return {
      headSha: parseBranchHeaders(raw).headSha,
      staged: files.filter((f) => f.staged).map((f) => f.path),
      unstaged: new Set(files.filter((f) => !f.staged).map((f) => f.path)),
    };
  } catch {
    return null;
  }
}

/** What the run did to the checkout, read from git before and after it. */
function runOutcome(
  before: Checkout | null,
  after: Checkout | null,
  exitCode: number | null,
): Pick<CommitClose, 'committed' | 'hookFixes'> {
  if (exitCode === 0) return { committed: true, hookFixes: [] };
  if (!before || !after) return { committed: false, hookFixes: [] };
  if (before.headSha !== after.headSha) return { committed: true, hookFixes: [] };
  const hookFixes = before.staged.filter((p) => !before.unstaged.has(p) && after.unstaged.has(p));
  return { committed: false, hookFixes };
}

/**
 * Spawn `git commit` and stream parsed pre-commit/prek events. Resolves, once
 * it is spawned, with a cancel (the process tree); `onClose` runs once after
 * the child exits.
 */
export async function streamGitCommit(
  cwd: string,
  message: string,
  options: { allowEmpty?: boolean },
  onEvent: (event: HookEvent) => void,
  onClose: (result: CommitClose) => void,
): Promise<{ cancel: () => void }> {
  const before = await readCheckout(cwd);
  const args = ['commit'];
  if (options.allowEmpty) args.push('--allow-empty');
  args.push('-m', message);

  const child = spawn('git', args, { cwd, env: gitEnv() });
  const parser = createParser();
  let cancelled = false;

  let outBuf = '';
  let errBuf = '';
  function pumpLines(chunk: Buffer, kind: 'out' | 'err') {
    const ref = kind === 'out' ? outBuf : errBuf;
    const combined = ref + chunk.toString('utf8');
    const parts = combined.split('\n');
    const tail = parts.pop() ?? '';
    if (kind === 'out') outBuf = tail;
    else errBuf = tail;
    for (const line of parts) {
      for (const ev of parser.feed(line)) onEvent(ev);
    }
  }

  child.stdout.on('data', (c: Buffer) => pumpLines(c, 'out'));
  child.stderr.on('data', (c: Buffer) => pumpLines(c, 'err'));
  child.on('close', (exitCode, signal) => {
    for (const tail of [outBuf, errBuf]) {
      if (tail.length > 0) {
        for (const ev of parser.feed(tail)) onEvent(ev);
      }
    }
    for (const ev of parser.flush()) onEvent(ev);
    void readCheckout(cwd).then((after) =>
      onClose({
        exitCode,
        signal,
        // A commit that landed just before the cancel reached it still landed.
        cancelled: cancelled && exitCode !== 0,
        ...runOutcome(before, after, exitCode),
      }),
    );
  });

  return {
    cancel: () => {
      cancelled = true;
      // The whole tree: on Windows a kill of git.exe leaves its hooks running.
      killTree(child);
    },
  };
}

/** Push to remote; a failure throws a `RemoteError`. Ten minutes, not git's
 *  usual 15 s: a pre-push hook may run a project's tests or build first. */
export async function pushBranch(cwd: string): Promise<void> {
  try {
    await git(cwd, ['push'], GIT_PUSH_TIMEOUT_MS);
  } catch (err) {
    const remote = await pushUrl(cwd, runGit);
    throw RemoteError.of('Could not push', err, { remote, op: 'push' });
  }
}

/**
 * Whether the checkout at `cwd` has commits on top of `sha` (a PR's last
 * commit): `sha` is a strict ancestor of HEAD. False when HEAD is `sha`,
 * behind it, elsewhere, or when `sha` isn't in the local repo.
 */
export async function headHasMovedPast(cwd: string, sha: string): Promise<boolean> {
  try {
    const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
    if (head === sha) return false;
    await git(cwd, ['merge-base', '--is-ancestor', sha, 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

/** Whether a remote-tracking branch holds `sha` (it was pushed, as far as
 *  the last fetch knows). */
export async function isCommitOnRemote(cwd: string, sha: string): Promise<boolean> {
  try {
    return (await git(cwd, ['branch', '-r', '--contains', sha])).trim() !== '';
  } catch {
    return false;
  }
}
