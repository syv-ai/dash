import type { IpcResponse } from '../../types';
import type { LocalTaskDefaults, WorkspaceConfig } from '../../workspaceConfig';
import type { Direct } from '../contract';

/** A project's `.dash/config.json` workspace config and its local-only task defaults. */
export interface WorkspaceConfigInvoke {
  /** Merged config (config.json + config.local.json); `shared` reads config.json alone. */
  'workspaceConfig:read': Direct<
    'readWorkspaceConfig',
    [projectPath: string, opts?: { shared?: boolean }],
    IpcResponse<WorkspaceConfig | null>
  >;
  'workspaceConfig:write': Direct<
    'writeWorkspaceConfig',
    [args: { projectPath: string; config: WorkspaceConfig }],
    IpcResponse<void>
  >;
  /** `.dash/config.local.json`'s local-only task defaults alone (extra arguments). */
  'workspaceConfig:readLocal': Direct<
    'readLocalTaskDefaults',
    [projectPath: string],
    IpcResponse<LocalTaskDefaults>
  >;
  /** Set them, keeping the file's other keys; Dash keeps the file out of git. */
  'workspaceConfig:writeLocal': Direct<
    'writeLocalTaskDefaults',
    [args: { projectPath: string; defaults: LocalTaskDefaults }],
    IpcResponse<void>
  >;
}
