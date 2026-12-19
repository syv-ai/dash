import type { HealthPoint } from '../../systemHealth';
import { invoke, returns, type DomainContract } from './define';

export const systemHealthContract = {
  /** The timeline the health popover draws, asked for once as it opens; its settings arrive through `settings:push`. */
  'systemHealth:history': invoke([], returns<HealthPoint[]>()),
} satisfies DomainContract<'systemHealth'>;
