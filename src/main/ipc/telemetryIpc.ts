import { telemetryContract } from '@shared/ipc/contracts';
import type { IpcErrorCode } from '@shared/ipcResponse';
import type { RendererErrorReport } from '@shared/telemetry';
import { implement } from './implement';
import { rendererEvent, telemetryService } from '@main/services/telemetry';

/** The codes of a failed call whose message can hold git's words, which name branches and repositories. */
const GIT_WORDS_CODES: readonly unknown[] = ['UNKNOWN', 'REMOTE', 'BUSY'] satisfies IpcErrorCode[];

/**
 * A report's message, but for a failed call's that can hold git's words: its
 * code instead. A boot failure's starts with its module, so that two modules
 * failing alike read, and are throttled, apart.
 */
function reportedMessage({ name, message, code, module }: RendererErrorReport): string {
  const withheld = name === 'IpcFailure' && (!code || GIT_WORDS_CODES.includes(code));
  const sent = withheld ? `IPC call failed (${code ?? 'no code'})` : message;
  return module ? `${module}: ${sent}` : sent;
}

export function registerTelemetryIpc(): void {
  implement(telemetryContract, {
    'telemetry:capture': (_event, event, properties) => {
      // An event the renderer may not send is dropped, not refused: the list is policy.
      const allowed = rendererEvent(event, properties);
      if (allowed) telemetryService.capture(allowed.event, allowed.properties);
    },
    // A renderer error (src/renderer/platform/telemetry.ts): rebuilt as an Error
    // so posthog-node parses its stack; scrubbed and throttled in TelemetryService.
    'telemetry:exception': (_event, report) => {
      const message = reportedMessage(report);
      const err = new Error(message);
      err.name = report.name;
      err.stack = report.stack ?? `${report.name}: ${message}`;
      telemetryService.captureException(err, { source: `renderer:${report.source}` });
    },
    'telemetry:getStatus': () => telemetryService.getStatus(),
    'telemetry:setEnabled': (_event, enabled) => telemetryService.setEnabled(enabled),
  });
}
