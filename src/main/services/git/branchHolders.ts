import { existsSync, readdirSync, readFileSync } from 'fs';
import * as path from 'path';
import { samePath } from '@main/utils/samePath';
import { caughtAs } from '@shared/caught';
import { gitDirs, NotAGitRepoError } from './gitPresence';
import { listWorktrees } from './gitWorktrees';

/** `read()`, or `none` where the file or folder it reads isn't there. */
function unlessMissing<T>(read: () => T, none: T): T {
  try {
    return read();
  } catch (err) {
    // ENOTDIR: a stray file among git's folders, a `.DS_Store` say.
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return none;
    throw err;
  }
}

const HEADS = 'refs/heads/';

/** The branches the rebase or bisect under way in `gitDir` puts back when it ends. */
function returningBranches(gitDir: string): string[] {
  const lines = (...file: string[]) =>
    unlessMissing(() => readFileSync(path.join(gitDir, ...file), 'utf8'), '').split(/\r?\n/);
  const rebased = [
    ...lines('rebase-merge', 'head-name'),
    // The other branches a `rebase --update-refs` moves.
    ...lines('rebase-merge', 'update-refs'),
    ...lines('rebase-apply', 'head-name'),
  ].flatMap((line) => (line.startsWith(HEADS) ? [line.slice(HEADS.length)] : []));
  // A `bisect reset` cut short can leave the second file alone, and git then sees no bisect.
  const bisected = existsSync(path.join(gitDir, 'BISECT_LOG')) ? lines('BISECT_START') : [];
  return [...rebased, ...bisected.filter(Boolean)];
}

/**
 * Each branch a worktree of the repo at `cwd` has, with the worktrees that have
 * it: checked out, or in a rebase or bisect that comes back to it. `git worktree
 * list` calls the latter detached, though git refuses to delete their branch, so
 * that is read from the files git itself decides by. Rejects when it can't tell.
 */
export async function heldBranches(cwd: string): Promise<Map<string, string[]>> {
  const worktrees = await listWorktrees(cwd);
  const commonDir = gitDirs(cwd)?.commonDir;
  const [main] = worktrees;
  if (!commonDir || !main) throw new NotAGitRepoError(cwd);

  const held = new Map<string, string[]>();
  const hold = (branch: string, worktree: string) =>
    held.set(branch, [...(held.get(branch) ?? []), worktree]);

  for (const { branch, path: worktree } of worktrees) if (branch) hold(branch, worktree);
  for (const branch of returningBranches(commonDir)) hold(branch, main.path);
  // Not through each worktree's folder: a locked one's may be on a drive that isn't there now.
  const linked = path.join(commonDir, 'worktrees');
  for (const name of unlessMissing(() => readdirSync(linked), [])) {
    const gitDir = path.join(linked, name);
    const branches = returningBranches(gitDir);
    if (branches.length === 0) continue;
    // Half removed without it: git counts such a one as no worktree.
    const dotGit = unlessMissing(() => readFileSync(path.join(gitDir, 'gitdir'), 'utf8'), '');
    if (!dotGit) continue;
    const worktree = path.dirname(path.resolve(gitDir, dotGit.trimEnd()));
    for (const branch of branches) hold(branch, worktree);
  }
  return held;
}

/** The worktrees of the repo at `cwd` that have `branch`, as `heldBranches` tells them. */
export async function worktreesHolding(cwd: string, branch: string): Promise<string[]> {
  return (await heldBranches(cwd)).get(branch) ?? [];
}

/** Completes "<branch> is …" for a branch git calls taken, in the words of New task's notice. */
export async function whereInUse(projectPath: string, branch: string): Promise<string> {
  const [holder] = await worktreesHolding(projectPath, branch).catch(
    caughtAs('branchHolders.whereInUse', []),
  );
  if (!holder) return 'in use';
  return samePath(holder, projectPath)
    ? "in use in the project's own checkout"
    : `in use in the worktree at ${holder}`;
}
