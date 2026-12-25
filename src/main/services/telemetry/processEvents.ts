import type { App } from 'electron';
import { caught } from '@shared/caught';
import type { TelemetryService } from './TelemetryService';
import type { TelemetryEvent } from './telemetryEvent';

type ProcessGone = TelemetryEvent<'process_gone'>['properties'];

const CHILD_KINDS: Readonly<Record<string, ProcessGone['kind']>> = {
  GPU: 'gpu',
  Utility: 'utility',
};

/**
 * Follow this run to its end, for what ends without an error reaching any
 * catch: a process of Dash's that is gone, a window that stops answering, a
 * preload that throws, and the run itself (`app_ended_uncleanly`). Only
 * Electron's own words for the kind and the reason are sent, never a process's
 * name.
 */
export function followRun(
  app: Pick<App, 'on'>,
  telemetry: Pick<
    TelemetryService,
    'captureProcessGone' | 'isEnding' | 'noteQuitting' | 'noteSessionEnd'
  >,
): void {
  const gone = (kind: ProcessGone['kind'], reason: ProcessGone['reason'] | 'clean-exit') => {
    if (reason === 'clean-exit' || telemetry.isEnding()) return;
    console.info(`[processEvents] ${kind} process gone: ${reason}`);
    telemetry.captureProcessGone({ kind, reason });
  };
  app.on('render-process-gone', (_event, _contents, { reason }) => gone('renderer', reason));
  app.on('child-process-gone', (_event, { type, reason }) =>
    gone(CHILD_KINDS[type] ?? 'other', reason),
  );
  app.on('before-quit', () => telemetry.noteQuitting());
  app.on('browser-window-created', (_event, window) => {
    window.on('unresponsive', () => gone('renderer', 'unresponsive'));
    window.webContents.on('preload-error', (_e, _path, error) => caught('preload', error));
    // Windows ends Dash with a shutdown or sign-out, and `before-quit` never comes.
    window.on('session-end', () => telemetry.noteSessionEnd());
  });
}
