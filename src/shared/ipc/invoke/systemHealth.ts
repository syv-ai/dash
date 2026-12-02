import type { HealthPoint } from '../../systemHealth';
import type { IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** System health. The renderer pushes its settings; main samples while the warning or the health icon is on. */
export interface SystemHealthInvoke {
  'systemHealth:history': Direct<'systemHealthHistory', [], IpcResponse<HealthPoint[]>>;
}
