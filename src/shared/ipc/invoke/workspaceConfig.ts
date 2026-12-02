import type { IpcResponse } from '../../ipcResponse';
import type { LocalTaskDefaults, WorkspaceConfig } from '../../workspaceConfig';
import type { Invoke } from '../contract';

/** A project's `.dash/config.json` workspace config and its local-only task defaults. */
export interface WorkspaceConfigInvoke {
  /** Merged config (config.json + config.local.json); `shared` reads config.json alone, and
   *  fails (rather than answer null, as for no file) for one that isn't a JSON object. */
  'workspaceConfig:read': Invoke<
    'readWorkspaceConfig',
    [projectPath: string, opts?: { shared?: boolean }],
    IpcResponse<WorkspaceConfig | null>
  >;
  /** Fails, writing nothing, over a config.json that isn't a JSON object. */
  'workspaceConfig:write': Invoke<
    'writeWorkspaceConfig',
    [args: { projectPath: string; config: WorkspaceConfig }],
    IpcResponse<void>
  >;
  /** `.dash/config.local.json`'s local-only task defaults alone (extra arguments); fails
   *  for a file that isn't a JSON object. */
  'workspaceConfig:readLocal': Invoke<
    'readLocalTaskDefaults',
    [projectPath: string],
    IpcResponse<LocalTaskDefaults>
  >;
  /** Set them, keeping the file's other keys (failing over one that isn't a JSON object);
   *  Dash keeps the file out of git. */
  'workspaceConfig:writeLocal': Invoke<
    'writeLocalTaskDefaults',
    [args: { projectPath: string; defaults: LocalTaskDefaults }],
    IpcResponse<void>
  >;
}
