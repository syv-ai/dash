import { errorText } from '@renderer/lib';
import type { MainEvent, MainEvents, SnapshotEvent } from '@shared/ipc';
import type {
  ArgsIn,
  Contract,
  DataOf,
  InvokeChannel,
  ResponseOf,
  SendChannel,
} from '@shared/ipc/contracts';
import type { FixPage } from '@shared/fixPages';
import type {
  IpcErrorCode,
  IpcFailure as IpcFailureResponse,
  IpcOk,
  IpcResponse,
} from '@shared/ipcResponse';
import { createBus, type EventBus } from './bus';
import { isAbortError } from './flight';

/** The preload bridge's type, declared on `Window` in `src/types/electron-api.d.ts`. */
export type ElectronAPI = Window['electronAPI'];

/** What `ipc().invoke(channel, …)` resolves to, for a caller that reads the response itself. */
export type InvokeResponse<C extends InvokeChannel> = ResponseOf<Contract[C]>;

/** The bridge's `invoke` and `send` narrowed to the channels a caller uses: a port a test fakes with just those. */
export interface ChannelPort<I extends InvokeChannel, S extends SendChannel = never> {
  invoke<C extends I>(channel: C, ...args: ArgsIn<Contract[C]>): Promise<InvokeResponse<C>>;
  send<C extends S>(channel: C, ...args: ArgsIn<Contract[C]>): void;
}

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
  /** Dash's page for the fix (`IpcResponse.link`). */
  readonly link?: FixPage;

  constructor(message: string, code: IpcErrorCode, link?: FixPage) {
    super(message);
    this.name = 'IpcFailure';
    this.code = code;
    if (link) this.link = link;
  }
}

/** An `IpcResponse`'s data, or a thrown `IpcFailure` with the response's `code`, `error` and `link`. */
export function unwrap<T>(response: IpcOk<T> | IpcFailureResponse): T {
  if (!response.success) throw new IpcFailure(response.error, response.code, response.link);
  // A void response's `data` is absent, which is the `undefined` its `T` is.
  return response.data as T;
}

/** Invoke a channel and unwrap its answer: the data, or a thrown `IpcFailure`. */
export async function request<C extends InvokeChannel>(
  channel: C,
  ...args: ArgsIn<Contract[C]>
): Promise<DataOf<Contract[C]>> {
  // TypeScript can't spread an argument tuple it only knows per channel, so the
  // bridge is called untyped here; the signature above holds the caller to the contract.
  const bridge = ipc() as unknown as {
    invoke(channel: string, ...args: unknown[]): Promise<IpcResponse<unknown>>;
  };
  return unwrap(await bridge.invoke(channel, ...(args as unknown[]))) as DataOf<Contract[C]>;
}

/** What went wrong, to show: the message, and Dash's page for the fix when main named one. */
export interface Problem {
  message: string;
  link?: FixPage;
}

/** Whether `error` says a newer ask replaced this one (in main, or in a resource), not that it failed. */
export function isSuperseded(error: unknown): boolean {
  return isAbortError(error) || (error instanceof IpcFailure && error.code === 'SUPERSEDED');
}

/** A caught error as a `Problem`. */
export function problemOf(error: unknown): Problem {
  const message = errorText(error);
  return error instanceof IpcFailure && error.link ? { message, link: error.link } : { message };
}

/**
 * What a whole-state event would carry now, for a first read beside `bus.on`.
 * Throws an `IpcFailure` as `unwrap` does. The bus never reads it on subscribe:
 * a handler that reacts to transitions (the activity sounds) must not take it as one.
 */
export async function snapshot<K extends SnapshotEvent>(channel: K): Promise<MainEvents[K]> {
  // The bridge answers the union of every snapshot's payload; the channel names which.
  return (await request('events:snapshot', channel)) as MainEvents[K];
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
const NO_MAIN: IpcResponse = {
  success: false,
  error: 'No main process',
  code: 'UNKNOWN',
};
const LOCAL: Record<string, () => string> = {
  getHomeDir: () => '',
  getPathForFile: () => '',
};

/**
 * For `?gallery` and other runs without main: a `window.electronAPI` whose invokes
 * resolve a failed response and whose subscriptions never fire, unless the
 * preload's bridge is there. Call it before anything reaches for `ipc()`.
 */
export function installElectronApiStub(): void {
  if (window.electronAPI) return;
  window.electronAPI = new Proxy({} as ElectronAPI, {
    get: (_target, name) => {
      // Not a thenable: awaiting the bridge (or resolving a promise with it) must not call it.
      if (typeof name !== 'string' || name === 'then') return undefined;
      if (name === 'on') return () => () => {};
      return LOCAL[name] ?? (() => Promise.resolve(NO_MAIN));
    },
  });
}
