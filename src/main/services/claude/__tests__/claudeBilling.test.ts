import { describe, expect, it } from 'vitest';
import { claudeBilling } from '../claudeBilling';

describe('claudeBilling', () => {
  it('bills per token for an API key, a key helper and a cloud provider', () => {
    for (const method of ['api_key', 'api_key_helper', 'third_party'] as const) {
      expect(claudeBilling(method, {}), method).toBe('api');
    }
  });

  it('a subscription for a claude.ai login', () => {
    expect(claudeBilling('claude.ai', {})).toBe('subscription');
  });

  it("an OAuth token: per token when it is the gateway's bearer token, else the subscription's", () => {
    expect(claudeBilling('oauth_token', { ANTHROPIC_AUTH_TOKEN: 't' })).toBe('api');
    expect(claudeBilling('oauth_token', { CLAUDE_CODE_OAUTH_TOKEN: 't' })).toBe('subscription');
    // Claude Code takes ANTHROPIC_AUTH_TOKEN ahead of CLAUDE_CODE_OAUTH_TOKEN.
    expect(
      claudeBilling('oauth_token', { ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 't' }),
    ).toBe('api');
  });

  it('nothing known when signed out or the method is unknown', () => {
    expect(claudeBilling('none', {})).toBeNull();
    expect(claudeBilling(null, { ANTHROPIC_API_KEY: 'k' })).toBeNull();
  });
});
