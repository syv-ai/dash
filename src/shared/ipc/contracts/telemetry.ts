import { z } from 'zod';
import { invoke, returns, type DomainContract } from './define';

/** What the renderer reports of an error (`RendererErrorReport`), bounded so one report can't be huge. */
const rendererErrorSchema = z.object({
  source: z.enum(['window', 'unhandledrejection', 'react-uncaught', 'react-caught', 'boot']),
  name: z.string().max(200),
  message: z.string().max(2_000),
  stack: z.string().max(16_000).optional(),
  code: z
    .string()
    .regex(/^[A-Z_]{1,40}$/)
    .optional(),
  module: z.string().max(100).optional(),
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
