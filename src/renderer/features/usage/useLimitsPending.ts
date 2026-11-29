import * as React from 'react';
import type { RateLimits } from '@shared/types';
import { storage, useStartupWindow } from '@renderer/platform';
import { LIMITS_EXPECTED, LIMITS_WAIT_MS } from './limitsExpected';

/**
 * Whether the account's limits are on their way: shortly after the window
 * loads, before the first reading, on an account that had limits last time
 * (`limitsExpectedModule` learns which). The usage row holds their columns as
 * skeletons meanwhile, so the rings land without moving it, and an account
 * without limits doesn't see skeletons come and go on every start.
 */
export function useLimitsPending(rateLimits: RateLimits | undefined): boolean {
  const starting = useStartupWindow(LIMITS_WAIT_MS);
  const [expected] = React.useState(() => storage.get(LIMITS_EXPECTED));
  return expected && starting && rateLimits === undefined;
}
