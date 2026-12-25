import { telemetryService } from './TelemetryService';

export { installGlobalErrorHandlers } from './globalErrorHandler';
export { reportLostProcesses } from './processEvents';
export { countBucket, durationBucket, memoryBucket } from './telemetryBuckets';
export { rendererEvent } from './rendererEvents';
export { telemetryService } from './TelemetryService';
export type { TelemetryEvent, TelemetryEventName } from './telemetryEvent';

/** Send the session's last events and stop the timers (quit). */
export function disposeTelemetry(): Promise<void> {
  return telemetryService.shutdown();
}
