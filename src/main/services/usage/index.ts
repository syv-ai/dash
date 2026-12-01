import { usageLimitService } from './UsageLimitService';

export { logLimitEvent } from './limitEventLog';
export { usageLimitService } from './UsageLimitService';
export { limitNotice } from './usageLimitState';

/** Clear the limit's resume timer (quit). */
export function disposeUsage(): void {
  usageLimitService.stop();
}
