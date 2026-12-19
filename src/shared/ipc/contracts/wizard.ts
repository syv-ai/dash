import { z } from 'zod';
import type { PortsViewToMain } from '../../portsWizardProtocol';
import { invoke, returns, send, type DomainContract } from './define';

/** `PortsViewToMain`: what the ports wizard's toast sends back. */
export const portsViewToMainSchema = z.union([
  z.object({
    type: z.literal('choice'),
    screen: z.literal('onboarding'),
    value: z.enum(['setup', 'not-now', 'not-relevant']),
  }),
  z.object({
    type: z.literal('choice'),
    screen: z.literal('done'),
    value: z.enum(['restart', 'later']),
  }),
  z.object({ type: z.literal('exit'), reason: z.enum(['user', 'shutdown-ack', 'error']) }),
  z.object({ type: z.literal('error'), message: z.string() }),
]) satisfies z.ZodType<PortsViewToMain>;

/** The wizards that author `.dash/` config (ports), shown as a toast. */
export const wizardContract = {
  'wizard:requestStart': invoke(
    [
      z.object({
        featureId: z.string(),
        taskId: z.string(),
        projectId: z.string(),
        cwd: z.string(),
        /** The person picked the wizard: past the dismissed and relevance gates. */
        force: z.boolean().optional(),
      }),
    ],
    returns<{ started: boolean; reason?: string }>(),
  ),
  'wizard:completed': invoke(
    [z.object({ featureId: z.string(), cwd: z.string() })],
    returns<boolean>(),
  ),
  /** The toast's choices (and its exit or close), routed to the matching wizard; main pushes its screens as events. */
  'wizard:message': send([
    z.object({ featureId: z.string(), taskId: z.string(), msg: portsViewToMainSchema }),
  ]),
} satisfies DomainContract<'wizard'>;
