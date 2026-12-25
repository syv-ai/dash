import { telemetryContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { rendererEvent, telemetryService } from '@main/services/telemetry';

export function registerTelemetryIpc(): void {
  implement(telemetryContract, {
    'telemetry:capture': (_event, event, properties) => {
      // An event the renderer may not send is dropped, not refused: the list is policy.
      const allowed = rendererEvent(event, properties);
      if (allowed) telemetryService.capture(allowed.event, allowed.properties);
    },
    'telemetry:exception': (_event, { source, ...parts }) => {
      telemetryService.captureReport(parts, { source: `renderer:${source}` });
    },
    'telemetry:getStatus': () => telemetryService.getStatus(),
    'telemetry:setEnabled': (_event, enabled) => telemetryService.setEnabled(enabled),
  });
}
