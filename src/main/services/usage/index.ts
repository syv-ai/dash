import { limitReadingsService } from './LimitReadingsService';
import { usageLimitService } from './UsageLimitService';

export { logLimitEvent } from './limitEventLog';
export { limitReadingsService } from './LimitReadingsService';
export { usageLimitService } from './UsageLimitService';
export { readUsageHistory } from './usageHistory';
export { limitNotice } from './usageLimitState';

/** Clear the limits' timers (quit). */
export function disposeUsage(): void {
  usageLimitService.stop();
  limitReadingsService.stop();
}
