import { killAllScaffolds } from './ScaffoldService';

export { broadcastProjectsChanged } from './projectEvents';
export { startProjectGitWatches } from './projectGit';
export {
  expandUserPath,
  inspectPath,
  repoNameFromUrl,
  uniqueFolderName,
} from './projectSourcePaths';
export { killScaffold, resizeScaffold, startScaffold, writeScaffold } from './ScaffoldService';
export {
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalTaskDefaults,
  writeWorkspaceConfig,
} from './WorkspaceConfigService';

/** Kill every project generator still running (quit). */
export function disposeProjects(): void {
  killAllScaffolds();
}
