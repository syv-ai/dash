import { z } from 'zod';
import { invoke, returns, type DomainContract } from './define';

/** What the renderer reports of an error (`RendererErrorReport`). Its text has no limit here:
 *  main scrubs it, then caps it, and a name cut in half first would no longer read as one to scrub. */
const rendererErrorSchema = z.object({
  source: z.enum(['window', 'unhandledrejection', 'react-uncaught', 'react-caught', 'boot']),
  name: z.string(),
  message: z.string(),
  stack: z.string().optional(),
  code: z
    .string()
    .regex(/^[A-Z_]{1,40}$/)
    .optional(),
  module: z.string().optional(),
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
