import type { ArgsIn, Contract, InvokeChannel, ResponseOf, SendChannel } from './contracts';
import type { EventArgs, MainEvent, Unsubscribe } from './events';

/**
 * What the preload exposes as `window.electronAPI` (beside `LocalBridge`):
 * `invoke` and `send` by channel, typed from the contract (`./contracts`), and
 * `on` for every event main sends.
 */
export interface IpcBridge {
  invoke<C extends InvokeChannel>(
    channel: C,
    ...args: ArgsIn<Contract[C]>
  ): Promise<ResponseOf<Contract[C]>>;
  send<C extends SendChannel>(channel: C, ...args: ArgsIn<Contract[C]>): void;
  /** The one subscription; `bus` (`renderer/platform`) is built on it. */
  on<K extends MainEvent>(channel: K, handler: (...args: EventArgs<K>) => void): Unsubscribe;
}
