import { workspaceConfigContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import {
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalTaskDefaults,
  writeWorkspaceConfig,
} from '@main/services/projects';
import { knownProject } from './known';

export function registerWorkspaceConfigIpc(): void {
  implement(workspaceConfigContract, {
    'workspaceConfig:read': (_event, projectPath, opts) => {
      const load = opts?.shared ? loadSharedWorkspaceConfig : loadWorkspaceConfig;
      return load(knownProject({ path: projectPath }).path);
    },
    'workspaceConfig:write': (_event, { projectPath, config }) =>
      writeWorkspaceConfig(knownProject({ path: projectPath }).path, config),
    'workspaceConfig:readLocal': (_event, projectPath) =>
      loadLocalTaskDefaults(knownProject({ path: projectPath }).path),
    'workspaceConfig:writeLocal': (_event, { projectPath, defaults }) =>
      saveLocalTaskDefaults(knownProject({ path: projectPath }).path, defaults),
  });
}
