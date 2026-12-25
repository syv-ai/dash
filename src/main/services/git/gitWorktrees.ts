import * as path from 'path';
import { git } from './gitCommand';

/** A checkout git has registered for a repo: the main one or a linked worktree. */
interface RegisteredWorktree {
  /** In the platform's own spelling (git prints `C:/x` on Windows). */
  path: string;
  /** Null when HEAD is detached. */
  branch: string | null;
}

/**
 * Parse `git worktree list --porcelain`. Prunable entries stay in: git refuses
 * a second worktree on their branch until `git worktree prune` runs.
 */
export function parseWorktreeList(out: string): RegisteredWorktree[] {
  const worktrees: RegisteredWorktree[] = [];
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) {
      worktrees.push({ path: path.normalize(line.slice('worktree '.length)), branch: null });
      continue;
    }
    const branch = /^branch refs\/heads\/(.+)$/.exec(line)?.[1];
    const current = worktrees.at(-1);
    if (branch && current) current.branch = branch;
  }
  return worktrees;
}

/** Every worktree git has registered for the repo at `cwd`; rejects when git can't say. */
export async function listWorktrees(cwd: string): Promise<RegisteredWorktree[]> {
  return parseWorktreeList(await git(cwd, ['worktree', 'list', '--porcelain']));
}
