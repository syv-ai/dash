import type { AuthMethod } from '@main/claudeContract/cliSchemas';
import type { ClaudeBilling } from '@shared/claudeBilling';

/**
 * How a session signed in with `authMethod` (`claude auth status`) is billed,
 * under `env`, the env it runs with; null when it isn't signed in or the
 * method is unknown. An OAuth token is either a gateway's bearer token
 * (ANTHROPIC_AUTH_TOKEN, which Claude Code takes first) or a subscription's
 * long-lived one (CLAUDE_CODE_OAUTH_TOKEN, from `claude setup-token`).
 */
export function claudeBilling(
  authMethod: AuthMethod | null,
  env: Readonly<Record<string, string>>,
): ClaudeBilling | null {
  switch (authMethod) {
    case 'api_key':
    case 'api_key_helper':
    case 'third_party':
      return 'api';
    case 'oauth_token':
      return env.ANTHROPIC_AUTH_TOKEN ? 'api' : 'subscription';
    case 'claude.ai':
      return 'subscription';
    case 'none':
    case null:
      return null;
  }
}
