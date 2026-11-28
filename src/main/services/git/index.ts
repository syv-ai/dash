export { parseBlameIncremental } from './blameParser';
export { buildSourceCommand } from './cloneMethods';
export { commitLinks } from './commitLinks';
export { startWatching, stopWatching } from './FileWatcherService';
export { LOCAL_CONFIG_EXCLUDE_ENTRY, WORKTREES_EXCLUDE_ENTRY } from './gitExclude';
export { hasGit, mainCheckout, withinGitRepo } from './gitPresence';
export { GitService } from './GitService';
export type { ParserEvent } from './preCommitParser';
export { unwatchWorkingTree, watchWorkingTree } from './WorkingTreeWatcher';
