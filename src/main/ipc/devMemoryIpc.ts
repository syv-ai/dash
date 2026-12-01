import { z } from 'zod';
import { devMemoryLog } from '@main/utils/devMemoryLog';
import { on } from './handle';

const report = z.record(z.string(), z.number());
const event = z.object({
  name: z.string().max(64),
  fields: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
});

/** The renderer's half of the dev memory log (D205). Only a dev renderer
 *  sends, and the log drops both until a dev run starts it. */
export function registerDevMemoryIpc(): void {
  on('devMemory:report', [report], (_event, r) => devMemoryLog.noteRenderer(r));
  on('devMemory:event', [event], (_event, e) => devMemoryLog.event(e.name, e.fields));
}
