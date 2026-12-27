import { z } from 'zod';
import type { UsageHistory, UsagePeriod } from '../../usageHistory';
import { invoke, returns, type DomainContract } from './define';

const ofAccount = z.object({ accountId: z.string() });

export const usageContract = {
  /** What the account did on this machine, by day and in all. */
  'usage:readHistory': invoke([ofAccount], returns<UsageHistory>()),
  /** What its usage of the last day and week went to; Claude Code takes seconds to say. */
  'usage:readDrivers': invoke([ofAccount], returns<UsagePeriod[]>()),
} satisfies DomainContract<'usage'>;
