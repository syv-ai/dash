import * as React from 'react';
import type { RateLimits } from '@shared/rateLimits';
import { storage, useStartupWindow } from '@renderer/platform';
import { LIMITS_EXPECTED, LIMITS_WAIT_MS } from './limitsExpected';

/**
 * Whether the account's limits are on their way (`limitsExpectedModule`), so
 * the usage row holds skeletons; an account without limits doesn't see
 * skeletons come and go on every start.
 */
export function useLimitsPending(rateLimits: RateLimits | undefined): boolean {
  const starting = useStartupWindow(LIMITS_WAIT_MS);
  const [expected] = React.useState(() => storage.get(LIMITS_EXPECTED));
  return expected && starting && rateLimits === undefined;
}
