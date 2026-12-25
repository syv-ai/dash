/**
 * A typed publish/subscribe bus: the renderer's one implementation. `M` maps
 * each channel to its payload (`void` for none).
 *
 * - A handler that throws does not stop the others (`caught`).
 * - An `emit` made inside a handler is delivered after the event in hand has
 *   reached every handler, so events arrive in the order they were emitted.
 * - Unsubscribing inside a handler is safe; a handler removed before its turn
 *   is not called.
 */

import type { PayloadArgs, Unsubscribe } from '@shared/ipc';
import { caught } from '@shared/caught';

export type { Unsubscribe };

export interface EventBus<M> {
  on<K extends keyof M>(channel: K, handler: (...args: PayloadArgs<M, K>) => void): Unsubscribe;
  emit<K extends keyof M>(channel: K, ...args: PayloadArgs<M, K>): void;
  /** Handlers per channel, for tests and the CDP smoke script. A channel with none is absent. */
  counts(): Record<string, number>;
}

export interface BusOptions<M> {
  /**
   * Runs when a channel gets its first handler; what it returns runs when the
   * channel loses its last. This is where a bus attaches to its source.
   */
  onFirst?: (channel: keyof M) => Unsubscribe | void;
}

interface Subscription {
  handler: (...args: unknown[]) => void;
  live: boolean;
}

interface Channel {
  subscriptions: Subscription[];
  detach: Unsubscribe | void;
}

export function createBus<M>(options: BusOptions<M> = {}): EventBus<M> {
  const channels = new Map<keyof M, Channel>();
  const pending: Array<{ channel: keyof M; args: unknown[] }> = [];
  let delivering = false;

  function deliver(channel: keyof M, args: unknown[]): void {
    // A copy: a handler may subscribe or unsubscribe while the event is delivered.
    for (const subscription of [...(channels.get(channel)?.subscriptions ?? [])]) {
      if (!subscription.live) continue;
      try {
        subscription.handler(...args);
      } catch (error) {
        caught('bus.handler', error, `a handler of ${String(channel)} threw`);
      }
    }
  }

  return {
    on(channel, handler) {
      let entry = channels.get(channel);
      if (!entry) {
        // Attach first: if the source refuses the channel, nothing is registered.
        entry = { subscriptions: [], detach: options.onFirst?.(channel) };
        channels.set(channel, entry);
      }
      const subscription: Subscription = {
        handler: handler as (...args: unknown[]) => void,
        live: true,
      };
      entry.subscriptions.push(subscription);
      const { subscriptions, detach } = entry;

      return () => {
        if (!subscription.live) return;
        subscription.live = false;
        subscriptions.splice(subscriptions.indexOf(subscription), 1);
        if (subscriptions.length > 0) return;
        channels.delete(channel);
        detach?.();
      };
    },

    emit(channel, ...args) {
      pending.push({ channel, args });
      if (delivering) return;
      delivering = true;
      try {
        for (let next = pending.shift(); next; next = pending.shift()) {
          deliver(next.channel, next.args);
        }
      } finally {
        delivering = false;
      }
    },

    counts() {
      const counts: Record<string, number> = {};
      for (const [channel, { subscriptions }] of channels) {
        counts[String(channel)] = subscriptions.length;
      }
      return counts;
    },
  };
}
