import type { AutoUpdateStatus, IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** Electron auto-updater. Updates download on their own and install on quit; the renderer observes `autoUpdate:status` and restarts once it's ready. */
export interface AutoUpdateInvoke {
  'autoUpdate:check': Direct<'autoUpdateCheck', [], IpcResponse<void>>;
  /** Manual retry after a failed auto-download. */
  'autoUpdate:download': Direct<'autoUpdateDownload', [], IpcResponse<void>>;
  'autoUpdate:quitAndInstall': Direct<'autoUpdateQuitAndInstall', [], IpcResponse<void>>;
  'autoUpdate:getEnabled': Direct<'autoUpdateGetEnabled', [], IpcResponse<boolean>>;
  'autoUpdate:setEnabled': Direct<'autoUpdateSetEnabled', [enabled: boolean], IpcResponse<void>>;
  'autoUpdate:getStatus': Direct<'autoUpdateGetStatus', [], IpcResponse<AutoUpdateStatus>>;
}
