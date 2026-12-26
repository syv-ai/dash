import type { BranchInfo } from '@shared/git';
import type { CreateTaskOptions } from '@shared/types';

/**
 * Whether the local branch the user picks is what the task runs on. A new
 * branch in a worktree is cut from the fetched `origin/<name>` instead.
 */
export function isDirectCheckout(opts: { createNewBranch: boolean; useWorktree: boolean }) {
  return !opts.createNewBranch || !opts.useWorktree;
}

/** The fields of `CreateTaskOptions` that say where the task runs. */
type CheckoutKey = 'kind' | 'baseRef' | 'pushRemote' | 'branch' | 'updateFromRemote';
export type TaskCheckout = CreateTaskOptions extends infer O
  ? O extends unknown
    ? Pick<O, Extract<keyof O, CheckoutKey>>
    : never
  : never;

/**
 * Where the New Task dialog's task runs; null when a worktree has no branch
 * to use (submit is gated on it, so only defensively). A repo with no
 * commits, or no git at all, runs in the project folder.
 */
export function taskCheckout(opts: {
  repoHasNoCommits: boolean;
  useWorktree: boolean;
  createNewBranch: boolean;
  gitReady: boolean;
  branch: BranchInfo | null;
  /** Fast-forward the branch first (a direct checkout behind its upstream). */
  updateFromRemote: boolean;
  pushRemote: boolean;
  /** Start from the main task's branch: it, in place of `branch`, in a worktree on a new one. */
  mainTaskBranch?: string;
}): TaskCheckout | null {
  const { branch, updateFromRemote } = opts;
  // Worktrees need a base commit.
  if (opts.repoHasNoCommits) return { kind: 'in-place-no-git' };
  if (opts.useWorktree) {
    // The local branch by its full ref: its last commit, pushed or not, and never a tag's of its name.
    if (opts.mainTaskBranch) {
      const baseRef = `refs/heads/${opts.mainTaskBranch}`;
      return { kind: 'worktree-new-branch', baseRef, pushRemote: opts.pushRemote };
    }
    if (!branch) return null;
    if (opts.createNewBranch) {
      return { kind: 'worktree-new-branch', baseRef: branch.ref, pushRemote: opts.pushRemote };
    }
    return { kind: 'worktree-existing', branch: branch.name, updateFromRemote };
  }
  if (opts.gitReady && branch)
    return { kind: 'in-place-checkout', branch: branch.name, updateFromRemote };
  return { kind: 'in-place-no-git' };
}
