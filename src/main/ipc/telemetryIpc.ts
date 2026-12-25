import { telemetryContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { caught } from '@shared/caught';
import { isRendererEventName, telemetryService } from '@main/services/telemetry';

export function registerTelemetryIpc(): void {
  implement(telemetryContract, {
    'telemetry:capture': (_event, event, properties) => {
      if (isRendererEventName(event)) {
        // Unchecked by the contract: `capture` holds them to the event's schema.
        telemetryService.capture(event, properties as never);
      } else {
        caught('telemetry.rendererEvent', new Error('not an event the renderer sends'), event);
      }
    },
    'telemetry:exception': (_event, { source, ...parts }) => {
      telemetryService.captureReport(parts, { source: `renderer:${source}` });
    },
    'telemetry:getStatus': () => telemetryService.getStatus(),
    'telemetry:setEnabled': (_event, enabled) => telemetryService.setEnabled(enabled),
  });
}
