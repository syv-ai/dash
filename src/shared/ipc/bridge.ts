import type {
  ArgsIn,
  Contract,
  InvokeChannel as ContractInvoke,
  ResponseOf,
  SendChannel as ContractSend,
} from './contracts';
import type { EventArgs, MainEvent, Unsubscribe } from './events';
import type { InvokeChannel, InvokeMap } from './invoke';
import type { SendChannel, SendMap } from './send';

/**
 * What the preload exposes as `window.electronAPI`: `invoke` and `send` by
 * channel for the contract's channels, a method per channel still in the maps
 * (named by its `method`), and `on` for every event main sends. The preload is
 * checked against it, so a method that is missing, extra, or wired to another
 * channel fails to compile.
 */

/** A bridge function branded with its channel, so one channel's method cannot stand in for another's even when their signatures match. */
type Via<C, A extends unknown[], R> = ((...args: A) => R) & { readonly __channel?: C };

export type InvokeMethod<C extends InvokeChannel> = Via<
  C,
  InvokeMap[C]['args'],
  Promise<InvokeMap[C]['result']>
>;
export type SendMethod<C extends SendChannel> = Via<C, SendMap[C]['args'], void>;

export type InvokeBridge = {
  [C in InvokeChannel as InvokeMap[C]['method']]: InvokeMethod<C>;
};

export type SendBridge = {
  [C in SendChannel as SendMap[C]['method']]: SendMethod<C>;
};

/** The bridge by channel name, typed from the contract (`./contracts`). */
export interface ChannelBridge {
  invoke<C extends ContractInvoke>(
    channel: C,
    ...args: ArgsIn<Contract[C]>
  ): Promise<ResponseOf<Contract[C]>>;
  send<C extends ContractSend>(channel: C, ...args: ArgsIn<Contract[C]>): void;
  /** The one subscription; `bus` (`renderer/platform`) is built on it. */
  on<K extends MainEvent>(channel: K, handler: (...args: EventArgs<K>) => void): Unsubscribe;
}

/** The method-named functions serve the channels still in `InvokeMap`/`SendMap`. */
export type IpcBridge = InvokeBridge & SendBridge & ChannelBridge;
