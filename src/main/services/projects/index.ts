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
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalTaskDefaults,
  writeWorkspaceConfig,
} from './workspaceConfig';

/** Close every git presence watch (quit). */
export function disposeProjects(): void {
  gitPresenceWatcher.dispose();
}
