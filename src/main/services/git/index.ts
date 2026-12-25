import { gitHost } from './GitHost';
import { gitStatusWatcher } from './GitStatusWatcher';
import { workingTreeWatcher } from './WorkingTreeWatcher';

export { whereInUse, worktreesHolding } from './branchHolders';
export { buildSourceCommand } from './cloneMethods';
export { getCommitDetail, getCommitGraph } from './commitGraph';
export { listCommitFiles, listCommits } from './commitHistory';
export { searchFolderContents, searchPlainFolder } from './contentSearch';
export { searchCommits } from './commitSearch';
export { gitStatusWatcher } from './GitStatusWatcher';
export { LOCAL_CONFIG_EXCLUDE_ENTRY, WORKTREES_EXCLUDE_ENTRY } from './gitExclude';
export {
  branchExists,
  branchLocation,
  checkoutBranch,
  fetchAndListBranches,
  getCurrentBranch,
  listKnownBranches,
  remoteBranchExists,
  updateBranchToRemote,
} from './gitBranches';
export { streamGitCommit, headHasMovedPast, isCommitOnRemote, pushBranch } from './gitCommit';
export {
  addToGitignore,
  discardFiles,
  stageAllChanges,
  stageFiles,
  unstageAllChanges,
  unstageFiles,
} from './gitIndex';
export { gitDirs, hasGit, mainCheckout, withinGitRepo } from './gitPresence';
export { gitStderr } from './gitStderr';
export { listWorktrees } from './gitWorktrees';
export { GitPresenceWatcher } from './GitPresenceWatcher';
export { detectRepo, ensureGitExcluded, getOriginUrl, initGitRepo } from './gitRepo';
export type { GitDetection } from './gitRepo';
export { getGitStatus, getGitUpstream, getUpstreamCommits } from './gitStatus';
export {
  checkoutVsHead,
  ensureCommits,
  fetchHeadInto,
  fetchOriginBranch,
  filesAtCommit,
  localDiffStat,
  MissingCommitError,
  prLocalStats,
  preparePrBranch,
} from './localCommits';
export { GIT_LOCAL_TIMEOUT_MS, GIT_PUSH_TIMEOUT_MS, runGit, wrapGitError } from './gitCommand';
export type { RunGit } from './gitCommand';
export { listDirectoryEntries, listPlainFolder } from './plainFolder';
export { listCommitTree, listWorkingTree } from './repoListing';
export { RemoteError, remoteFailure } from './remoteFailure';
export { blameFileAt, readFileAtRevision, readStagedFile } from './revisionFiles';
export { workingTreeWatcher } from './WorkingTreeWatcher';

/** Close the git host and the page-held git watches (quit). */
export function disposeGit(): void {
  gitHost.dispose();
  gitStatusWatcher.dispose();
  workingTreeWatcher.dispose();
}
