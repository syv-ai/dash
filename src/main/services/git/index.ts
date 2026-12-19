import { gitHost } from './GitHost';
import { stopGitStatusWatches } from './gitStatusWatch';
import { stopGitPresenceWatches } from './gitPresenceWatch';
import { stopWorkingTreeWatches } from './workingTreeWatcher';

export { buildSourceCommand } from './cloneMethods';
export { listCommitFiles, listCommits } from './commitHistory';
export {
  gitWatchCount,
  isGitStatusWatched,
  unwatchGitStatus,
  watchGitStatus,
} from './gitStatusWatch';
export { LOCAL_CONFIG_EXCLUDE_ENTRY, WORKTREES_EXCLUDE_ENTRY } from './gitExclude';
export { gitDirs, hasGit, mainCheckout, withinGitRepo } from './gitPresence';
export { gitStderr } from './gitStderr';
export {
  startGitPresenceWatches,
  syncGitPresenceWatches,
  gitPresenceWatchCount,
} from './gitPresenceWatch';
export { GitService } from './GitService';
export type { GitDetection } from './GitService';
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
export { unwatchWorkingTree, watchWorkingTree, workingTreeWatchCount } from './workingTreeWatcher';

/** Close every git watch and the git host (quit). */
export function disposeGit(): void {
  gitHost.dispose();
  stopGitStatusWatches();
  stopGitPresenceWatches();
  stopWorkingTreeWatches();
}
