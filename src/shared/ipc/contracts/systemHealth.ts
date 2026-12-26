import { z } from 'zod';
import type { HealthPoint, StopProcessOutcome } from '../../systemHealth';
import { invoke, returns, type DomainContract } from './define';

export const systemHealthContract = {
  /** The timeline the health popover draws, asked for once as it opens; its settings arrive through `settings:push`. */
  'systemHealth:history': invoke([], returns<HealthPoint[]>()),
  /** End a process a task started, with what runs under it, but nothing that
   *  leads a kernel session of its own: the answer names that. Rejects when
   *  Dash refuses to, can't tell whose it is, or something it killed still runs after; an app
   *  that hasn't quit is answered, as it is only asked. */
  'systemHealth:stopProcess': invoke(
    [
      z.object({
        taskId: z.string(),
        pid: z.number().int().positive(),
        /** As its row was shown with: another process may have the pid by now. */
        startedAt: z.number(),
        /** As its row was shown, which decides what the person was asked. */
        detached: z.boolean(),
      }),
    ],
    returns<StopProcessOutcome>(),
  ),
} satisfies DomainContract<'systemHealth'>;
