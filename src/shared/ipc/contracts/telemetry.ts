import { z } from 'zod';
import { invoke, returns, type DomainContract } from './define';

/** Free text cut at `max`: a long one shortens the report, where a `.max()` would refuse it whole. */
const cutAt = (max: number) => z.string().transform((text) => text.slice(0, max));

/** What the renderer reports of an error (`RendererErrorReport`), bounded so one report can't be huge. */
const rendererErrorSchema = z.object({
  source: z.enum(['window', 'unhandledrejection', 'react-uncaught', 'react-caught', 'boot']),
  name: cutAt(200),
  message: cutAt(2_000),
  stack: cutAt(16_000).optional(),
  code: z
    .string()
    .regex(/^[A-Z_]{1,40}$/)
    .optional(),
  module: cutAt(100).optional(),
});

/** PostHog telemetry: capture, and opting in or out. */
export const telemetryContract = {
  /** An event and its properties; main drops one outside its allowed list. */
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
