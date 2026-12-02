import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** Electron auto-updater. Updates download on their own and install on quit; the renderer observes `autoUpdate:status` and restarts once it's ready. */
export interface AutoUpdateInvoke {
  'autoUpdate:check': Invoke<'autoUpdateCheck', [], IpcResponse<void>>;
  'autoUpdate:quitAndInstall': Invoke<'autoUpdateQuitAndInstall', [], IpcResponse<void>>;
  'autoUpdate:getEnabled': Invoke<'autoUpdateGetEnabled', [], IpcResponse<boolean>>;
  'autoUpdate:setEnabled': Invoke<'autoUpdateSetEnabled', [enabled: boolean], IpcResponse<void>>;
}
