/** A renderer error for PostHog error tracking; main scrubs and throttles it. */
export interface RendererErrorReport {
  /** `window` (error event), `unhandledrejection`, `react-uncaught`, `react-caught`, `boot` (a store module's init). */
  source: 'window' | 'unhandledrejection' | 'react-uncaught' | 'react-caught' | 'boot';
  name: string;
  message: string;
  stack?: string;
  /** An `IpcFailure`'s code. */
  code?: string;
  /** The store module whose init failed (`boot`). */
  module?: string;
}
