import { telemetryContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { rendererEvent, TelemetryService } from '@main/services/telemetry';

export function registerTelemetryIpc(): void {
  implement(telemetryContract, {
    'telemetry:capture': (_event, event, properties) => {
      // An event the renderer may not send is dropped, not refused: the list is policy.
      const allowed = rendererEvent(event, properties);
      if (allowed) TelemetryService.capture(allowed.event, allowed.properties);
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
