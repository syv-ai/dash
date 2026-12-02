import type { HealthPoint } from '../../systemHealth';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** System health. The renderer pushes its settings; main samples while the warning or the health icon is on. */
export interface SystemHealthInvoke {
  'systemHealth:history': Invoke<'systemHealthHistory', [], IpcResponse<HealthPoint[]>>;
}
