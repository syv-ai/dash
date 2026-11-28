/**
 * The two rules every async operation in the renderer needs, in one place:
 * latest-wins (`createGeneration`) and join-the-one-in-flight (`singleFlight`).
 * `createResource` is built on the first; a store's own operations (a restart,
 * a load-more, a poll) use them directly.
 */

/** One run of an operation. `current` turns false, and `signal` aborts, when a later run begins or the generation ends. */
export interface Token {
  readonly current: boolean;
  readonly signal: AbortSignal;
}

export interface Generation {
  /** Start a run: every earlier token goes stale. Check `token.current` after each await. */
  begin(): Token;
  /** Make every outstanding token stale without starting a run (a dispose, a detach, a clear). */
  end(): void;
}

export function createGeneration(): Generation {
  let controller: AbortController | null = null;
  const end = () => {
    controller?.abort(abortError());
    controller = null;
  };
  return {
    begin() {
      end();
      const mine = (controller = new AbortController());
      return {
        get current() {
          return controller === mine;
        },
        signal: mine.signal,
      };
    },
    end,
  };
}

/** What a superseded operation rejects with. */
export function abortError(message = 'Superseded'): DOMException {
  return new DOMException(message, 'AbortError');
}

/** Whether `error` says "superseded", not "failed": the caller has nothing to report. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export interface SingleFlight<K, T> {
  /** Run `work` for `key`, or join the run already in flight for it. */
  run(key: K): Promise<T>;
  /** Whether a run for `key` is in flight. */
  busy(key: K): boolean;
}

/**
 * At most one run of `work` per key at a time: a call made while one is in
 * flight gets that run's promise. A call made after it settled runs again.
 */
export function singleFlight<K, T>(
  work: (key: K) => Promise<T>,
  keyOf: (key: K) => string = String,
): SingleFlight<K, T> {
  const flights = new Map<string, Promise<T>>();
  return {
    run(key) {
      const id = keyOf(key);
      const joined = flights.get(id);
      if (joined) return joined;
      const flight = (async () => work(key))().finally(() => flights.delete(id));
      flights.set(id, flight);
      return flight;
    },
    busy: (key) => flights.has(keyOf(key)),
  };
}
