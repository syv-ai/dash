import type { App } from 'electron';
import { caught } from '@shared/caught';
import type { TelemetryEvent } from './telemetryEvent';

const CHILD_KINDS: Readonly<Record<string, string>> = { GPU: 'gpu', Utility: 'utility' };

/**
 * Report what ends without an error reaching any catch: a process of Dash's
 * that is gone, a window that stops answering, a preload that throws. Only
 * Electron's own words for the kind and the reason are sent, never a process's
 * name. Until `isQuitting`, as Dash ends its own processes on the way out.
 */
export function reportLostProcesses(
  app: Pick<App, 'on'>,
  capture: (event: TelemetryEvent['event'], properties: TelemetryEvent['properties']) => void,
  isQuitting: () => boolean,
): void {
  const gone = (kind: string, reason: string) => {
    if (reason === 'clean-exit' || isQuitting()) return;
    console.error(`[processEvents] ${kind} process gone: ${reason}`);
    capture('process_gone', { kind, reason });
  };
  app.on('render-process-gone', (_event, _contents, { reason }) => gone('renderer', reason));
  app.on('child-process-gone', (_event, { type, reason }) =>
    gone(CHILD_KINDS[type] ?? 'other', reason),
  );
  app.on('browser-window-created', (_event, window) => {
    window.once('unresponsive', () => gone('renderer', 'unresponsive'));
    window.webContents.on('preload-error', (_e, _path, error) => caught('preload', error));
  });
}
