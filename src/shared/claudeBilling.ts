import type { StatusLineData } from './statusLine';

/**
 * How a task's session pays for Claude: per token, through an API key, a
 * gateway or a cloud provider, or with a Claude subscription.
 */
export type ClaudeBilling = 'api' | 'subscription';

/**
 * Whether a task's session is billed per token: main read so from its sign-in,
 * and its status line hasn't since reported limits, which only a subscription
 * has. `claude auth status` names an API key the person never approved in
 * Claude Code, while the session itself signs in with the subscription.
 */
export function billedPerToken(
  billing: ClaudeBilling | undefined,
  line: Pick<StatusLineData, 'rateLimits'> | undefined,
): boolean {
  return billing === 'api' && line?.rateLimits === undefined;
}
