export { parseBlameIncremental } from './blameParser';
export { buildSourceCommand } from './cloneMethods';
export {
  gitWatchCount,
  isWatching,
  startWatching,
  stopAll,
  stopWatching,
} from './FileWatcherService';
export { LOCAL_CONFIG_EXCLUDE_ENTRY, WORKTREES_EXCLUDE_ENTRY } from './gitExclude';
export { gitDirs, hasGit, mainCheckout, withinGitRepo } from './gitPresence';
export { gitStderr } from './gitStderr';
export {
  startGitPresenceWatches,
  stopGitPresenceWatches,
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
export { listPlainFolder } from './plainFolder';
export { RemoteError, remoteFailure } from './remoteFailure';
export type { ParserEvent } from './preCommitParser';
export {
  stopWorkingTreeWatches,
  unwatchWorkingTree,
  watchWorkingTree,
  workingTreeWatchCount,
} from './WorkingTreeWatcher';
