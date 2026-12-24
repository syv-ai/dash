import { gitPresenceWatcher } from './projectGit';

export { broadcastProjectChanged } from './projectEvents';
export { declaredDefaultBranch, projectDefaultBranch } from './projectDefaultBranch';
export { gitPresenceWatcher, redetectProjectGitAt, startProjectGitWatches } from './projectGit';
export {
  expandUserPath,
  inspectPath,
  repoNameFromUrl,
  uniqueFolderName,
} from './projectSourcePaths';
export { startScaffold } from './scaffoldRun';
export {
  loadLocalConfig,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalConfig,
  writeWorkspaceConfig,
} from './workspaceConfig';

/** Close every git presence watch (quit). */
export function disposeProjects(): void {
  gitPresenceWatcher.dispose();
}
