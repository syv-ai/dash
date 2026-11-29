/**
 * Whether the local branch the user picks is what the task runs on. A new
 * branch in a worktree is cut from the fetched `origin/<name>` instead.
 */
export function isDirectCheckout(opts: { createNewBranch: boolean; useWorktree: boolean }) {
  return !opts.createNewBranch || !opts.useWorktree;
}
