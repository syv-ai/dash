import { existsSync, readdirSync, readFileSync } from 'fs';
import * as path from 'path';
import { listWorktrees } from './gitBranches';
import { gitDirs, NotAGitRepoError } from './gitPresence';

/** `read()`, or `none` where the file or folder it reads isn't there. */
function unlessMissing<T>(read: () => T, none: T): T {
  try {
    return read();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return none;
    throw err;
  }
}

/** Whether the rebase or bisect under way in `gitDir` puts `branch` back when it ends. */
function returnsTo(gitDir: string, branch: string): boolean {
  const lines = (...file: string[]) =>
    unlessMissing(() => readFileSync(path.join(gitDir, ...file), 'utf8'), '').split(/\r?\n/);
  const ref = `refs/heads/${branch}`;
  return (
    lines('rebase-merge', 'head-name').includes(ref) ||
    // The other branches a `rebase --update-refs` moves.
    lines('rebase-merge', 'update-refs').includes(ref) ||
    lines('rebase-apply', 'head-name').includes(ref) ||
    // A `bisect reset` cut short can leave the second file alone, and git then sees no bisect.
    (existsSync(path.join(gitDir, 'BISECT_LOG')) && lines('BISECT_START').includes(branch))
  );
}

/**
 * The worktrees of the repo at `cwd` that have `branch`: checked out, or in a
 * rebase or bisect that comes back to it. `git worktree list` calls the latter
 * detached, though git refuses to delete their branch, so that is read from
 * the files git itself decides by. Rejects when it can't tell.
 */
export async function worktreesHolding(cwd: string, branch: string): Promise<string[]> {
  const worktrees = await listWorktrees(cwd);
  const commonDir = gitDirs(cwd)?.commonDir;
  const [main] = worktrees;
  if (!commonDir || !main) throw new NotAGitRepoError(cwd);

  const holders = worktrees.filter((w) => w.branch === branch).map((w) => w.path);
  if (returnsTo(commonDir, branch)) holders.push(main.path);
  // Not through each worktree's folder: a locked one's may be on a drive that isn't there now.
  const linked = path.join(commonDir, 'worktrees');
  for (const name of unlessMissing(() => readdirSync(linked), [])) {
    const gitDir = path.join(linked, name);
    if (!returnsTo(gitDir, branch)) continue;
    const dotGit = readFileSync(path.join(gitDir, 'gitdir'), 'utf8').trimEnd();
    holders.push(path.dirname(path.resolve(gitDir, dotGit)));
  }
  return holders;
}
