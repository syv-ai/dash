/**
 * The store `init()` contract (D8). A store's subscriptions, timers and first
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
import { installErrorReporting } from '../lib/telemetry';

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

/**
 * Run an `init` and return the teardown of everything it registered, last
 * first. If it throws, what it had registered is torn down before the throw
 * goes on: a failed init leaves nothing behind.
 */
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
        console.error('[boot] a teardown threw', error);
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

/** First in every boot: from here on an uncaught error or rejection is reported. */
export const platformModule: StoreModule = {
  name: 'platform',
  init: ({ add }) => add(installErrorReporting()),
};
