import { TelemetryService } from './TelemetryService';

export { installGlobalErrorHandlers } from './globalErrorHandler';
export { countBucket, durationBucket, memoryBucket } from './telemetryBuckets';
export { rendererEvent } from './rendererEvents';
export { TelemetryService } from './TelemetryService';
export type { TelemetryEvent } from './telemetryEvent';

/** Send the session's last events and stop the timers (quit). */
export function disposeTelemetry(): Promise<void> {
  return TelemetryService.shutdown();
}
