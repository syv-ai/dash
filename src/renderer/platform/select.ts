import type { Unsubscribe } from './bus';

/** What `onSelect` needs of a store: zustand's `getState` and `subscribe`. */
export interface Subscribable<S> {
  getState(): S;
  subscribe(listener: (state: S, prev: S) => void): Unsubscribe;
}

export interface SelectOptions<T> {
  /** Run once now with the current value (`prev` undefined). Default false. */
  immediate?: boolean;
  /** When two values are the same; default `Object.is`. */
  equals?: (a: T, b: T) => boolean;
}

/**
 * Run `run` each time `select`'s value changes: a store module's reaction to
 * a slice of another store, the effect-with-deps of a component turned into a
 * subscription. Returns the unsubscribe.
 */
export function onSelect<S, T>(
  store: Subscribable<S>,
  select: (state: S) => T,
  run: (next: T, prev: T | undefined) => void,
  { immediate = false, equals = Object.is }: SelectOptions<T> = {},
): Unsubscribe {
  let current = select(store.getState());
  const off = store.subscribe((state) => {
    const next = select(state);
    if (equals(next, current)) return;
    const prev = current;
    current = next;
    run(next, prev);
  });
  if (immediate) run(current, undefined);
  return off;
}

/**
 * Several stores as one for `onSelect`, whose `select` then reads them
 * itself: it is asked again whenever any of them changes.
 */
export function anyOf(...stores: ReadonlyArray<Subscribable<unknown>>): Subscribable<void> {
  return {
    getState: () => undefined,
    subscribe: (listener) => {
      const offs = stores.map((store) => store.subscribe(() => listener(undefined, undefined)));
      return () => offs.forEach((off) => off());
    },
  };
}

/** Equal when both are arrays (or plain objects) with the same items by `Object.is`. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || Array.isArray(a) !== Array.isArray(b)) return false;
  return ka.every(
    (k) =>
      Object.prototype.hasOwnProperty.call(b, k) &&
      Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}
