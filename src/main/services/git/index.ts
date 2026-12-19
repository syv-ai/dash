import { gitHost } from './GitHost';
import { gitStatusWatcher } from './GitStatusWatcher';
import { workingTreeWatcher } from './WorkingTreeWatcher';

export { buildSourceCommand } from './cloneMethods';
export { getCommitDetail, getCommitGraph } from './commitGraph';
export { listCommitFiles, listCommits } from './commitHistory';
export { gitStatusWatcher } from './GitStatusWatcher';
export { LOCAL_CONFIG_EXCLUDE_ENTRY, WORKTREES_EXCLUDE_ENTRY } from './gitExclude';
export {
  branchExists,
  branchLocation,
  checkoutBranch,
  fetchAndListBranches,
  getCheckedOutBranches,
  getCurrentBranch,
  listKnownBranches,
  remoteBranchExists,
  updateBranchToRemote,
} from './gitBranches';
export { commitStreamed, hasMovedPast, isOnRemote, pushBranch } from './gitCommit';
export {
  addToGitignore,
  discardFiles,
  stageAll,
  stageFiles,
  unstageAll,
  unstageFiles,
} from './gitIndex';
export { gitDirs, hasGit, mainCheckout, withinGitRepo } from './gitPresence';
export { gitStderr } from './gitStderr';
export { GitPresenceWatcher } from './GitPresenceWatcher';
export { detectRepo, ensureExcluded, getOriginUrl, initGitRepo } from './gitRepo';
export type { GitDetection } from './gitRepo';
export { getGitStatus, getUpstream, getUpstreamCommits } from './gitStatus';
export {
  checkoutVsHead,
  ensureCommits,
  fetchHeadInto,
  fetchOriginBranch,
  filesAtCommit,
  GIT_LOCAL_TIMEOUT_MS,
  GIT_PUSH_TIMEOUT_MS,
  localDiffStat,
  MissingCommitError,
  prLocalStats,
  preparePrBranch,
  runGit,
} from './localCommits';
export type { RunGit } from './localCommits';
export { listDirectoryEntries, listPlainFolder } from './plainFolder';
export { listCommitTree, listWorkingTree } from './repoListing';
export { RemoteError, remoteFailure } from './remoteFailure';
export { blameAt, showAtRevision, showStaged } from './revisionFiles';
export { workingTreeWatcher } from './WorkingTreeWatcher';

/** Close the git host and the page-held git watches (quit). */
export function disposeGit(): void {
  gitHost.dispose();
  gitStatusWatcher.dispose();
  workingTreeWatcher.dispose();
}
