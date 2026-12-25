import { workspaceConfigContract } from '@shared/ipc/contracts';
import { windowBucket } from '@shared/telemetryBuckets';
import { telemetryService } from '@main/services/telemetry';
import { implement } from './implement';
import {
  loadLocalConfig,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalConfig,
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
      loadLocalConfig(knownProject({ path: projectPath }).path),
    'workspaceConfig:writeLocal': async (_event, { projectPath, config }) => {
      await saveLocalConfig(knownProject({ path: projectPath }).path, config);
      // Sent only as the person changed it (`valuesToLocal`).
      if (!config.session) return;
      const { autoCompactWindow } = config.session;
      telemetryService.capture('auto_compact_window_set', {
        window_bucket: windowBucket(autoCompactWindow),
      });
    },
  });
}
