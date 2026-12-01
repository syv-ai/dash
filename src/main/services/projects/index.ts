import { killAllScaffolds } from './ScaffoldService';

export { broadcastProjectsChanged } from './projectEvents';
export { startProjectGitWatches } from './projectGit';
export { expandUserPath, inspectPath } from './projectSourcePaths';
export { killScaffold, resizeScaffold, startScaffold, writeScaffold } from './ScaffoldService';
export {
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  writeLocalTaskDefaults,
  writeWorkspaceConfig,
} from './WorkspaceConfigService';

/** Kill every project generator still running (quit). */
export function disposeProjects(): void {
  killAllScaffolds();
}
