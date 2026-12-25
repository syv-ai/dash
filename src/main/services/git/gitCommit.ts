import { spawn } from 'child_process';
import { git, GIT_PUSH_TIMEOUT_MS, gitRead, runGit } from './gitCommand';
import { gitEnv } from './gitEnv';
import { parsePorcelainV2Z } from './gitStatus';
import { pushUrl } from './localCommits';
import { createParser } from './preCommitParser';
import { RemoteError } from './remoteFailure';
import { endGroup, inOwnGroup } from '@main/utils/killTree';
import { caught } from '@shared/caught';
import type { CommitClose, HookEvent } from '@shared/git';

/** HEAD's commit and its first parent; both null before the first commit. */
interface Head {
  sha: string | null;
  parent: string | null;
}

/** Null when git can't say. */
async function readHead(cwd: string): Promise<Head | null> {
  try {
    // One read, so the parent is that commit's own. --revs-only leaves out what
    // isn't there: a first commit's parent, or both before one.
    const revs = await git(cwd, ['rev-parse', '--revs-only', 'HEAD', 'HEAD^@']);
    const [sha = null, parent = null] = revs.split('\n').filter(Boolean);
    return { sha, parent };
  } catch (err) {
    caught('gitCommit.head', err);
    return null;
  }
}

/** Which tracked files are staged and unstaged. */
interface TrackedChanges {
  staged: string[];
  unstaged: Set<string>;
}

/** Null when git can't say. */
async function readTrackedChanges(cwd: string): Promise<TrackedChanges | null> {
  try {
    const files = parsePorcelainV2Z(
      await gitRead(cwd, ['status', '--porcelain=v2', '-z', '--untracked-files=no']),
    );
    return {
      staged: files.filter((f) => f.staged).map((f) => f.path),
      unstaged: new Set(files.filter((f) => !f.staged).map((f) => f.path)),
    };
  } catch (err) {
    caught('gitCommit.trackedChanges', err);
    return null;
  }
}

/** What a commit run changes in a checkout. Read apart: a file list too long to read says nothing about HEAD. */
interface Checkout {
  head: Head | null;
  changes: TrackedChanges | null;
}

async function readCheckout(cwd: string): Promise<Checkout> {
  const [head, changes] = await Promise.all([readHead(cwd), readTrackedChanges(cwd)]);
  return { head, changes };
}

/** What the run did to the checkout, read from git before and after it. */
function runOutcome(
  before: Checkout,
  after: Checkout,
  exitCode: number | null,
): Pick<CommitClose, 'committed' | 'hookFixes'> {
  if (exitCode === 0) return { committed: true, hookFixes: [] };
  if (!before.head || !after.head) return { committed: null, hookFixes: [] };
  if (before.head.sha !== after.head.sha) {
    // A branch switched under the run moves HEAD too, but not onto a child of where it was.
    // Someone else's commit on top in the same moment can't be told from this run's.
    return { committed: after.head.parent === before.head.sha, hookFixes: [] };
  }
  if (!before.changes || !after.changes) return { committed: false, hookFixes: [] };
  const { staged, unstaged } = before.changes;
  const unstagedNow = after.changes.unstaged;
  return {
    committed: false,
    hookFixes: staged.filter((p) => !unstaged.has(p) && unstagedNow.has(p)),
  };
}

/**
 * Spawn `git commit` and stream parsed pre-commit/prek events. Resolves, once
 * it is spawned, with a cancel (git, its hooks and what they started); `onClose`
 * runs once after they have ended.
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

  const child = spawn('git', args, { cwd, env: gitEnv(), ...inOwnGroup() });
  const parser = createParser();
  let cancelled = false;
  let closed = false;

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
    closed = true;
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
      // Git has ended and its outcome is being read: there is nothing left to stop.
      if (closed || cancelled) return;
      // Git may have ended by itself, with what a hook left running still holding its output.
      cancelled = child.exitCode === null && child.signalCode === null;
      void endGroup(child);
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
  } catch (err) {
    caught('gitCommit.hasMovedPast', err);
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
