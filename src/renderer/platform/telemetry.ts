import type { RendererErrorReport } from '@shared/telemetry';
import { ipc } from './ipc';

/**
 * Renderer analytics: forwards an event to main, which owns the PostHog
 * client, the opt-out and the allowlist (telemetryIpc's renderer list,
 * docs/telemetry.md). Fire and forget; never throws.
 */
export function track(event: string, properties?: Record<string, string | number | boolean>): void {
  try {
    void ipc()
      .invoke('telemetry:capture', event, properties)
      .catch(() => {});
  } catch {
    // No bridge (gallery, tests): nothing to send.
  }
}

/** Send a renderer error to main for PostHog error tracking (scrubbed and throttled there);
 *  `module` names the store module whose init failed. */
export function reportError(
  source: RendererErrorReport['source'],
  error: unknown,
  module?: string,
): void {
  try {
    const err: Error & { code?: unknown } =
      error instanceof Error ? error : new Error(String(error));
    void ipc()
      .invoke('telemetry:exception', {
        source,
        name: err.name,
        message: err.message,
        // Main withholds a failed call's message, which the stack would repeat.
        stack: err.stack?.replace(err.message, ''),
        code: err.name === 'IpcFailure' && typeof err.code === 'string' ? err.code : undefined,
        module,
      })
      .catch(() => {});
  } catch {
    // No bridge: nothing to send.
  }
}

/**
 * Chromium raises this when a ResizeObserver callback resizes what it
 * observes; the spec defers those notifications to the next frame, so
 * nothing is lost, and it carries no stack to act on.
 */
const RESIZE_OBSERVER_LOOP = /^ResizeObserver loop/;

/** Report the renderer's uncaught errors and unhandled rejections, until the returned stop. */
export function installErrorReporting(): () => void {
  const onError = (e: ErrorEvent) => {
    if (!e.error && RESIZE_OBSERVER_LOOP.test(e.message)) return;
    reportError('window', e.error ?? e.message);
  };
  const onRejection = (e: PromiseRejectionEvent) => reportError('unhandledrejection', e.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
