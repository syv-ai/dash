import { telemetryContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { TelemetryService } from '@main/services/telemetry';

// Events the renderer is allowed to send (docs/telemetry.md).
const RENDERER_ALLOWED_EVENTS = new Set([
  'file_opened',
  'pr_opened',
  'branch_merged',
  'memory_warning_acted',
]);

export function registerTelemetryIpc(): void {
  implement(telemetryContract, {
    'telemetry:capture': (_event, event, properties) => {
      // An event outside the list is dropped, not refused: the list is policy.
      if (RENDERER_ALLOWED_EVENTS.has(event)) TelemetryService.capture(event, properties);
    },
    // A renderer error (src/renderer/platform/telemetry.ts): rebuilt as an Error
    // so posthog-node parses its stack; scrubbed and throttled in TelemetryService.
    'telemetry:exception': (_event, report) => {
      const err = new Error(report.message);
      err.name = report.name;
      err.stack = report.stack ?? `${report.name}: ${report.message}`;
      TelemetryService.captureException(err, { source: `renderer:${report.source}` });
    },
    'telemetry:getStatus': () => TelemetryService.getStatus(),
    'telemetry:setEnabled': (_event, enabled) => TelemetryService.setEnabled(enabled),
  });
}
