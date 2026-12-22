import { z } from 'zod';
import type { HealthPoint } from '../../systemHealth';
import { invoke, returns, type DomainContract } from './define';

export const systemHealthContract = {
  /** The timeline the health popover draws, asked for once as it opens; its settings arrive through `settings:push`. */
  'systemHealth:history': invoke([], returns<HealthPoint[]>()),
  /** End a process a task's session started, with everything under it; false when it had already ended. */
  'systemHealth:stopProcess': invoke(
    [z.object({ taskId: z.string(), pid: z.number().int().positive() })],
    returns<boolean>(),
  ),
} satisfies DomainContract<'systemHealth'>;
