import { caught, isAborted, setFaultSink } from '@shared/caught';
import { errorParts, type RendererErrorReport } from '@shared/telemetry';
import type { EventArgs, RendererEventName, RendererEvents } from '@shared/telemetryEvents';
import { ipc } from './ipc';

/**
 * Renderer analytics: forwards an event to main, which owns the PostHog
 * client and the opt-out (docs/telemetry.md). Fire and forget; never throws.
 */
export function track<E extends RendererEventName>(
  event: E,
  ...[properties]: EventArgs<RendererEvents[E]>
): void {
  try {
    void ipc()
      .invoke('telemetry:capture', event, properties)
      .catch((err: unknown) => caught('telemetry.track', err));
  } catch {
    // No bridge (gallery, tests): nothing to send.
  }
}

/** A report that failed is only logged: `caught` would report it, and fail again. */
const unsent = (err: unknown): void => console.info('[telemetry] a report was not sent:', err);

/** The errors reported already: one caught, then rethrown, comes by twice. */
const reported = new WeakSet<object>();

/** Send what may leave Dash of an error (`errorParts`, never its message) to main for
 *  PostHog error tracking; `source` is where it was caught, a name written in the code. */
export function reportError(source: string, error: unknown): void {
  try {
    if (typeof error === 'object' && error !== null) {
      if (reported.has(error)) return;
      reported.add(error);
    }
    const report: RendererErrorReport = { source, ...errorParts(error) };
    void ipc().invoke('telemetry:exception', report).catch(unsent);
  } catch (err) {
    unsent(err);
  }
}

/**
 * Chromium raises this when a ResizeObserver callback resizes what it
 * observes; the spec defers those notifications to the next frame, so
 * nothing is lost, and it carries no stack to act on.
 */
const RESIZE_OBSERVER_LOOP = /^ResizeObserver loop/;

/** An `error` event that came without its error, as one with the event's place for its only frame. */
function eventError({ filename, lineno, colno }: ErrorEvent): Error {
  const error = new Error();
  error.stack = `Error\n    at ? (${filename}:${lineno}:${colno})`;
  return error;
}

/** Report the renderer's uncaught errors, unhandled rejections and caught faults (`caught`), until the returned stop. */
export function installErrorReporting(): () => void {
  const onError = (e: ErrorEvent) => {
    if (!e.error && RESIZE_OBSERVER_LOOP.test(e.message)) return;
    reportError('window', e.error ?? eventError(e));
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    if (!isAborted(e.reason)) reportError('unhandledrejection', e.reason);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  setFaultSink(reportError);
  return () => {
    setFaultSink(null);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
