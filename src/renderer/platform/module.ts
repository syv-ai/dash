/**
 * The store `init()` contract. A store's subscriptions, timers and first
 * loads live in its module's `init`, which `app/boot.ts` runs once, in a
 * listed order, before React renders. What every `init` keeps:
 *
 * 1. Synchronous: it subscribes and starts first loads without awaiting them.
 * 2. Importing the module does nothing: no subscription, IPC call, timer or
 *    `localStorage` read at module level.
 * 3. It registers a teardown for each thing it starts (`scope.add`), as it
 *    starts it: if it throws half way, what it had started is still undone.
 * 4. It reads another store only if that store's module is in `after`.
 * 5. It does not assume React has rendered or will.
 * 6. First loads are idempotent: a second boot after teardown ends the same.
 * 7. A store on zustand `persist` sets `skipHydration: true` and rehydrates
 *    here, so hydration has one place in the boot order.
 * 8. A throw does not stop the app: boot reports it and carries on.
 */
import { clock } from './clock';
import { noteMeasuresCleared, startDevMemory } from './devMemory';
import { installErrorReporting } from './telemetry';
import { caught } from '@shared/caught';

export type Teardown = () => void;

/** What an `init` registers its teardowns with. */
export interface InitScope {
  add(teardown: Teardown): void;
}

export interface StoreModule {
  /** Unique in the boot order. */
  name: string;
  /** Modules whose `init` must have run before this one's. */
  after?: readonly string[];
  init(scope: InitScope): void;
}

/** Run an `init` and return the teardown of everything it registered, last first;
 *  a throw tears down what it had registered first. */
export function runInit(init: (scope: InitScope) => void): Teardown {
  const teardowns: Teardown[] = [];
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    for (const teardown of teardowns.reverse()) {
      try {
        teardown();
      } catch (error) {
        caught('module.teardown', error, 'a teardown threw');
      }
    }
  };
  try {
    init({ add: (teardown) => void teardowns.push(teardown) });
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

/** First in every boot: from here on an uncaught error or rejection is reported; in dev React's performance measures are cleared every minute and the memory log's reports start. */
export const platformModule: StoreModule = {
  name: 'platform',
  init: ({ add }) => {
    add(installErrorReporting());
    // React's dev build records a measure per render and nothing clears
    // them, so the renderer grows ~120 MB an hour. Not paused while hidden: a
    // night in the background would pile up hours of them before the catch-up.
    if (import.meta.env.DEV) {
      const clear = () => {
        noteMeasuresCleared(performance.getEntriesByType('measure').length);
        performance.clearMeasures();
      };
      add(clock.every(60_000, clear, { pauseWhen: 'never' }));
      add(startDevMemory());
    }
  },
};
