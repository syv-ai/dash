import type { HealthPoint } from '../../systemHealth';
import type { Direct } from '../contract';

/** System health. The renderer pushes its settings; main samples while the warning or the health icon is on. */
export interface SystemHealthInvoke {
  'systemHealth:history': Direct<'systemHealthHistory', [], HealthPoint[]>;
}
