import type { UsageHistory, UsagePeriod } from '@shared/usageHistory';
import { createResource, request } from '@renderer/platform';

/** What an account did on this machine, by its id. */
export const usageHistory = createResource<string, UsageHistory>({
  name: 'usage.history',
  key: (accountId) => accountId,
  fetch: (accountId) => request('usage:readHistory', { accountId }),
  staleMs: 60_000,
});

/** What an account's usage went to, by its id. Claude Code reads a week's transcripts for it. */
export const usageDrivers = createResource<string, UsagePeriod[]>({
  name: 'usage.drivers',
  key: (accountId) => accountId,
  fetch: (accountId) => request('usage:readDrivers', { accountId }),
  staleMs: 10 * 60_000,
});
