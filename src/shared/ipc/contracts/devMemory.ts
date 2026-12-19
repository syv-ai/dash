import { z } from 'zod';
import { send, type DomainContract } from './define';

/** The renderer's half of the dev memory log: only a dev renderer sends, and the log drops both until a dev run starts it. */
export const devMemoryContract = {
  /** The renderer's figures for the memory log, once a minute. */
  'devMemory:report': send([z.record(z.string(), z.number())]),
  /** A renderer event for the memory log. */
  'devMemory:event': send([
    z.object({
      name: z.string().max(64),
      fields: z
        .record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()]))
        .optional(),
    }),
  ]),
} satisfies DomainContract<'devMemory'>;
