import { telemetryService } from './TelemetryService';

export { installGlobalErrorHandlers } from './globalErrorHandler';
export { followRun } from './processEvents';
export { isRendererEventName, registerNames, UPDATE_ERROR_CODE } from './telemetryEvent';
export { telemetryService } from './TelemetryService';
export type { TelemetryEvent } from './telemetryEvent';

/** Send the session's last events and stop the timers (quit). */
export function disposeTelemetry(): Promise<void> {
  return telemetryService.shutdown();
}
