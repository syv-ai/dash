import { z } from 'zod';
import { ERROR_CODE, ERROR_NAME, FRAME_LINE, MAX_FRAMES } from '../../telemetry';
import { invoke, returns, type DomainContract } from './define';

/** What of an error leaves the renderer (`errorParts`), held to the shapes main sends. */
const errorPartsSchema = z.object({
  name: z.string().regex(ERROR_NAME),
  code: z.string().regex(ERROR_CODE).optional(),
  frames: z.array(z.string().regex(FRAME_LINE)).max(MAX_FRAMES),
  get cause() {
    return errorPartsSchema.optional();
  },
});
const rendererErrorSchema = errorPartsSchema.extend({ source: z.string() });

/** PostHog telemetry: capture, and opting in or out. */
export const telemetryContract = {
  /** An event and its properties; main drops one off its schema (`shared/telemetryEvents.ts`). */
  'telemetry:capture': invoke([z.string(), z.record(z.string(), z.unknown()).optional()]),
  'telemetry:exception': invoke([rendererErrorSchema]),
  'telemetry:getStatus': invoke(
    [],
    returns<{
      enabled: boolean;
      envDisabled: boolean;
      /** A dev run on the installed app's data (`--real-data`), which never sends. */
      realData: boolean;
    }>(),
  ),
  'telemetry:setEnabled': invoke([z.boolean()]),
} satisfies DomainContract<'telemetry'>;
