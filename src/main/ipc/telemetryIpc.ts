import { handle } from './handle';
import { z } from 'zod';
import { TelemetryService } from '@main/services/telemetry';

const rendererErrorSchema = z.object({
  source: z.enum(['window', 'unhandledrejection', 'react-uncaught', 'react-caught', 'boot']),
  name: z.string().max(200),
  message: z.string().max(2_000),
  stack: z.string().max(16_000).optional(),
});

// Events the renderer is allowed to send (docs/telemetry.md).
const RENDERER_ALLOWED_EVENTS = new Set([
  'file_opened',
  'pr_opened',
  'branch_merged',
  'memory_warning_acted',
]);

export function registerTelemetryIpc(): void {
  handle(
    'telemetry:capture',
    [
      z.looseObject({
        event: z.string(),
        properties: z.record(z.string(), z.unknown()).optional(),
      }),
    ],
    (_event, args) => {
      // An event outside the list is dropped, not refused: the list is policy.
      if (RENDERER_ALLOWED_EVENTS.has(args.event)) {
        TelemetryService.capture(args.event, args.properties);
      }
      return { success: true };
    },
  );

  // A renderer error (src/renderer/lib/telemetry.ts): rebuilt as an Error so
  // posthog-node parses its stack; scrubbed and throttled in TelemetryService.
  handle('telemetry:exception', [rendererErrorSchema], (_event, report) => {
    const err = new Error(report.message);
    err.name = report.name;
    err.stack = report.stack ?? `${report.name}: ${report.message}`;
    TelemetryService.captureException(err, { source: `renderer:${report.source}` });
    return { success: true };
  });

  handle('telemetry:getStatus', () => {
    return { success: true, data: TelemetryService.getStatus() };
  });

  handle('telemetry:setEnabled', [z.boolean()], (_event, enabled) => {
    TelemetryService.setEnabled(enabled);
    return { success: true, data: null };
  });
}
