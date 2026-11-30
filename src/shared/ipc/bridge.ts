import type { EventArgs, MainEvent, Unsubscribe } from './events';
import type { InvokeChannel, InvokeMap } from './invoke';
import type { SendChannel, SendMap } from './send';

/**
 * What the preload exposes as `window.electronAPI`, derived from the maps: a
 * method per invoke and send channel, named by the channel's `method`, and
 * `on` for every event main sends. The
 * preload is checked against it, so a method that is missing, extra, or wired
 * to another channel fails to compile.
 */

/** A bridge function branded with its channel, so one channel's method cannot stand in for another's even when their signatures match. */
type Via<C, A extends unknown[], R> = ((...args: A) => R) & { readonly __channel?: C };

export type InvokeMethod<C extends InvokeChannel> = Via<
  C,
  InvokeMap[C]['params'],
  Promise<InvokeMap[C]['result']>
>;
export type SendMethod<C extends SendChannel> = Via<C, SendMap[C]['args'], void>;

export type InvokeBridge = {
  [C in InvokeChannel as InvokeMap[C]['method']]: InvokeMethod<C>;
};

export type SendBridge = {
  [C in SendChannel as SendMap[C]['method']]: SendMethod<C>;
};

/** The one generic subscription; `bus` (`renderer/platform`) is built on it. */
export interface EventBridge {
  on<K extends MainEvent>(channel: K, handler: (...args: EventArgs<K>) => void): Unsubscribe;
}

export type IpcBridge = InvokeBridge & SendBridge & EventBridge;
