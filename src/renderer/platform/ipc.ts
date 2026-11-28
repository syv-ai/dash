import type { MainEvent, MainEvents } from '@shared/ipc';
import type { IpcErrorCode, IpcResponse } from '@shared/types';
import { createBus, type EventBus } from './bus';

/** The preload bridge's type, declared on `Window` in `src/types/electron-api.d.ts`. */
export type ElectronAPI = Window['electronAPI'];

declare global {
  interface Window {
    /** Dev only: main's event bus, for the CDP smoke script (`__dashBus.counts()`). */
    __dashBus?: EventBus<MainEvents>;
  }
}

/**
 * The bridge to main, looked up at call time so a test's `window.electronAPI`
 * mock is honoured. The only file that names `window.electronAPI`.
 */
export function ipc(): ElectronAPI {
  return window.electronAPI;
}

/** A failed `IpcResponse`, thrown by `unwrap`. */
export class IpcFailure extends Error {
  readonly code: IpcErrorCode;

  constructor(message: string, code: IpcErrorCode) {
    super(message);
    this.name = 'IpcFailure';
    this.code = code;
  }
}

/** An `IpcResponse`'s data, or a thrown `IpcFailure` with the response's `code` and `error`. */
export function unwrap<T>(response: IpcResponse<T>): T {
  if (!response.success) {
    throw new IpcFailure(response.error ?? 'The request failed', response.code ?? 'UNKNOWN');
  }
  return response.data as T;
}

/**
 * Main's events. The first handler on a channel attaches one IPC listener and
 * the last one leaving detaches it, which matters for the per-id channels
 * (`pty:data:<id>`). `bus.emit` is for tests: production code only subscribes.
 */
export const bus: EventBus<MainEvents> = createBus<MainEvents>({
  onFirst: (channel) => {
    const forward = (...args: unknown[]) =>
      (bus.emit as (channel: MainEvent, ...args: unknown[]) => void)(channel, ...args);
    return ipc().on(channel, forward);
  },
});

/** What the stub answers every invoke with. */
const NO_MAIN: IpcResponse<never> = {
  success: false,
  error: 'No main process',
  code: 'UNKNOWN',
};
const LOCAL: Record<string, () => string> = {
  getPlatform: () => '',
  getHomeDir: () => '',
  getPathForFile: () => '',
};

/**
 * For `?gallery` and other runs without main: installs a `window.electronAPI`
 * whose invokes resolve a failed response and whose subscriptions never fire.
 * Does nothing when the preload's bridge is there. Call it before anything
 * reaches for `ipc()`.
 */
export function installElectronApiStub(): void {
  if (window.electronAPI) return;
  window.electronAPI = new Proxy({} as ElectronAPI, {
    get: (_target, name) => {
      // Not a thenable: awaiting the bridge (or resolving a promise with it) must not call it.
      if (typeof name !== 'string' || name === 'then') return undefined;
      if (name === 'on' || /^on[A-Z]/.test(name)) return () => () => {};
      return LOCAL[name] ?? (() => Promise.resolve(NO_MAIN));
    },
  });
}
