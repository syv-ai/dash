/** What deleting a project also removes: its tasks' worktree folders, and
 *  their branches, locally and on the remote. */
export interface DeleteProjectOptions {
  deleteWorktreeDirs: boolean;
  deleteLocalBranches: boolean;
  deleteRemoteBranches: boolean;
}
