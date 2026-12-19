import { describe, it, expect, expectTypeOf } from 'vitest';
import type { z } from 'zod';
import type { PortsViewToMain } from '../../../portsWizardProtocol';
import { portsViewToMainSchema } from '../wizard';

describe('portsViewToMainSchema', () => {
  /** One of each PortsViewToMain variant, every choice value included. */
  const every: PortsViewToMain[] = [
    { type: 'choice', screen: 'onboarding', value: 'setup' },
    { type: 'choice', screen: 'onboarding', value: 'not-now' },
    { type: 'choice', screen: 'onboarding', value: 'not-relevant' },
    { type: 'choice', screen: 'done', value: 'restart' },
    { type: 'choice', screen: 'done', value: 'later' },
    { type: 'exit', reason: 'user' },
    { type: 'exit', reason: 'shutdown-ack' },
    { type: 'exit', reason: 'error' },
    { type: 'error', message: 'boom' },
  ];

  it('has a schema for every variant: a new one fails to compile until it gets one', () => {
    expectTypeOf<PortsViewToMain>().toExtend<z.output<typeof portsViewToMainSchema>>();
    expectTypeOf<z.output<typeof portsViewToMainSchema>>().toExtend<PortsViewToMain>();
  });

  it.each(every)('accepts %o', (msg) => {
    expect(portsViewToMainSchema.safeParse(msg).success).toBe(true);
  });

  it('refuses a choice its screen does not offer', () => {
    expect(
      portsViewToMainSchema.safeParse({ type: 'choice', screen: 'done', value: 'setup' }).success,
    ).toBe(false);
  });
});
