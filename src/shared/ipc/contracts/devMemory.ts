import { z } from 'zod';
import type { DevMemoryEvent, RendererMemoryReport } from '../../devMemory';
import { send, type DomainContract } from './define';

const reportSchema = z.record(z.string(), z.number()) satisfies z.ZodType<RendererMemoryReport>;

const eventSchema = z.object({
  name: z.string().max(64),
  fields: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
}) satisfies z.ZodType<DevMemoryEvent>;

/** The renderer's half of the dev memory log: only a dev renderer sends, and the log drops both until a dev run starts it. */
export const devMemoryContract = {
  /** The renderer's figures for the memory log, asked for at each sample (`devMemory:requestReport`). */
  'devMemory:report': send([reportSchema]),
  /** A renderer event for the memory log. */
  'devMemory:event': send([eventSchema]),
} satisfies DomainContract<'devMemory'>;
