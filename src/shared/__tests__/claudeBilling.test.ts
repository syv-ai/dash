import { describe, expect, it } from 'vitest';
import { billedPerToken } from '../claudeBilling';

const limits = { fiveHour: { usedPercentage: 1, resetsAt: 1 } };

describe('billedPerToken', () => {
  it('follows what main read from the sign-in', () => {
    expect(billedPerToken('api', undefined)).toBe(true);
    expect(billedPerToken('subscription', undefined)).toBe(false);
    expect(billedPerToken(undefined, undefined)).toBe(false);
  });

  it("a status line with the subscription's limits overrules it", () => {
    // An API key the person never approved in Claude Code: auth status names
    // it, the session signs in with the subscription.
    expect(billedPerToken('api', { rateLimits: limits })).toBe(false);
    expect(billedPerToken('api', { rateLimits: undefined })).toBe(true);
  });
});
