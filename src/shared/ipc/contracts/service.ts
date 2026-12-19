import { z } from 'zod';
import type { PortsServiceRequest } from '../../ports';
import { invoke, returns, type DomainContract } from './define';

const requestSchema = z.discriminatedUnion('op', [
  z.object({ taskId: z.string(), op: z.enum(['start', 'stop', 'logs']), label: z.string() }),
  z.object({ taskId: z.string(), op: z.enum(['startAll', 'stopAll']) }),
]) satisfies z.ZodType<PortsServiceRequest>;

/** The services an agent recorded for a task: run, stop and show their logs. */
export const serviceContract = {
  'service:run': invoke([requestSchema]),
  /** Each service's tab, by label, for the task (the argument). */
  'service:status': invoke([z.string()], returns<Record<string, { ownedTabId: string | null }>>()),
  /** The task's id, then the tab its service no longer owns. */
  'service:releaseTab': invoke([z.string(), z.string()]),
} satisfies DomainContract<'service'>;
