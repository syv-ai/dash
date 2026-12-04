import { killAllScaffolds } from './scaffoldPty';

export { broadcastProjectChanged } from './projectEvents';
export { declaredDefaultBranch, projectDefaultBranch } from './projectDefaultBranch';
export { startProjectGitWatches } from './projectGit';
export {
  expandUserPath,
  inspectPath,
  repoNameFromUrl,
  uniqueFolderName,
} from './projectSourcePaths';
export { killScaffold, resizeScaffold, startScaffold, writeScaffold } from './scaffoldPty';
export {
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalTaskDefaults,
  writeWorkspaceConfig,
} from './workspaceConfig';

/** Kill every project generator still running (quit). */
export function disposeProjects(): void {
  killAllScaffolds();
}
