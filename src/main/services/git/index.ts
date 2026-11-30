export { parseBlameIncremental } from './blameParser';
export { buildSourceCommand } from './cloneMethods';
export { isWatching, startWatching, stopAll, stopWatching } from './FileWatcherService';
export { LOCAL_CONFIG_EXCLUDE_ENTRY, WORKTREES_EXCLUDE_ENTRY } from './gitExclude';
export { hasGit, mainCheckout, withinGitRepo } from './gitPresence';
export {
  startGitPresenceWatches,
  stopGitPresenceWatches,
  syncGitPresenceWatches,
} from './gitPresenceWatch';
export { GitService } from './GitService';
export type { GitDetection } from './GitService';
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
  runGit,
} from './localCommits';
export type { RunGit } from './localCommits';
export { listPlainFolder } from './plainFolder';
export { remoteEnv } from './remoteEnv';
export { RemoteError, remoteFailure } from './remoteFailure';
export type { ParserEvent } from './preCommitParser';
export { stopWorkingTreeWatches, unwatchWorkingTree, watchWorkingTree } from './WorkingTreeWatcher';
