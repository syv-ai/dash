/**
 * The New Task modal's submit gating. A repo with no commits yet has no
 * branches and an unborn HEAD: no worktree is possible, so the task runs
 * in place, and submit must not wait for a branch that can never be picked.
 */
export interface TaskCreatabilityInput {
  /** The project is a git repo (HEAD may still be unborn). */
  gitReady: boolean;
  /** A branch fetch has completed at least once (so an empty list is meaningful). */
  branchFetchDone: boolean;
  /** The last branch fetch errored (we then don't know the real branch set). */
  branchError: boolean;
  branchCount: number;
  hasSelectedBranch: boolean;
}

export interface TaskCreatability {
  /** Confirmed git repo with no commits/branches yet — worktrees impossible. */
  repoHasNoCommits: boolean;
  requiresBranchSelection: boolean;
}

export function getTaskCreatability(input: TaskCreatabilityInput): TaskCreatability {
  const repoHasNoCommits =
    input.gitReady && input.branchFetchDone && !input.branchError && input.branchCount === 0;
  const requiresBranchSelection = input.gitReady && !repoHasNoCommits && !input.hasSelectedBranch;
  return { repoHasNoCommits, requiresBranchSelection };
}
