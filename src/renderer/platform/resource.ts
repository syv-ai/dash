/**
 * A keyed async value with one implementation of latest-wins. A store builds
 * its fetched data on this; components read it with `useResource`.
 *
 * What it guarantees:
 * 1. Per key, only the most recent `ensure`/`refresh`/`set`/`invalidate` is
 *    applied: an older response is dropped even if it lands last.
 * 2. `get(key)` never returns another key's data.
 * 3. A rejected fetch sets `status: 'error'` and keeps the data it had, stale.
 * 4. A superseded fetch's promise rejects with an `AbortError` (`isAbortError`)
 *    and writes nothing. No promise this module returns is ever an unhandled
 *    rejection: the state carries the failure, so `void r.refresh(key)` is safe.
 *
 * A refetch of a key that has data is silent until it lands: the state object
 * only changes when what it says changes, so a poll that finds nothing new
 * notifies nobody.
 */
import { caught } from '@shared/caught';
import { replaceEqualDeep } from '@renderer/lib';
import type { Unsubscribe } from './bus';
import { abortError, createGeneration, type Generation } from './flight';

/**
 * What a resource may hold: anything but `undefined`, which is how "not loaded"
 * reads. A fetch with nothing to return resolves `null`.
 */
export type Loaded = NonNullable<unknown> | null;

export interface ResourceState<T> {
  /** Undefined until the first success for this key. */
  data: T | undefined;
  /** The last failure, cleared by the next success. */
  error: unknown;
  /** `loading` only while there is no data to show; a refetch keeps `ready` (or `error`). */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The data is known to be out of date: after `invalidate()`, or a failed refetch. */
  stale: boolean;
}

/** What `useResource` returns: the state, and whether `data` is another key's (`keepPrevious`). */
export type ShownState<T> = ResourceState<T> & { placeholder: boolean };

type Fetch<K, T> = (key: K, signal: AbortSignal) => Promise<T>;
type Match<K> = K | ((key: K) => boolean);

export interface Resource<K, T extends Loaded> {
  /** The key's state: the same object until something changes. An unknown key gets the one frozen idle state. */
  get(key: K): ResourceState<T>;
  /** Fetch if absent, stale or failed; joins a fetch already in flight. */
  ensure(key: K): Promise<T>;
  /**
   * Always fetches, superseding the one in flight; with `via`, through that
   * function (a batch reply's slice, a load-more). A `via` fetch is the key's
   * fetch in flight like any other: a later `refresh`/`set`/`invalidate`/`clear`
   * drops it (so a poll drops a load-more, whose promise rejects with an
   * `AbortError`: run it again, or hold the poll meanwhile), and an `ensure`
   * meanwhile joins it.
   */
  refresh(key: K, via?: Fetch<K, T>): Promise<T>;
  /** Mark stale; refetch the keys that have subscribers. A fetch in flight is superseded: it began before the change. */
  invalidate(match?: Match<K>): void;
  /** Write through (an event that carries the data); supersedes any fetch in flight. */
  set(key: K, data: T): void;
  /** Whether a fetch for the key is in flight (one a `set` would supersede). */
  fetching(key: K): boolean;
  /** The first subscriber triggers `ensure(key)`. */
  subscribe(key: K, listener: () => void): Unsubscribe;
  /** `subscribe` bound to a key, the same function for the same key: for `useSyncExternalStore`. Safe in render: it evicts nothing. */
  subscriberFor(key: K): (listener: () => void) => Unsubscribe;
  /** The key as the resource compares it (`options.key`). */
  id(key: K): string;
  /** Forget the data (and supersede any fetch); keys that have subscribers load again from nothing. */
  clear(match?: Match<K>): void;
  /** The keys it holds (subscribed to, or kept since), matching `match`. For a store's own rules across keys; asks nothing. */
  keys(match?: Match<K>): K[];
  /** Whether anything subscribes to the key now. */
  subscribed(key: K): boolean;
  /**
   * Hear every key's state change, with the state before it. Unlike
   * `subscribe` it holds no key: it fetches nothing and keeps nothing from
   * eviction. For a store's own rules across keys (a poll, a notice), not
   * for components. A `clear` is silent; the reload after it is heard.
   */
  watch(listener: (key: K, state: ResourceState<T>, before: ResourceState<T>) => void): Unsubscribe;
}

export interface ResourceOptions<K, T extends Loaded> {
  /** For errors and devtools. */
  name: string;
  key: (key: K) => string;
  /** `signal` aborts when the fetch is superseded or its key cleared. */
  fetch: Fetch<K, T>;
  /** How long a success stays fresh for `ensure`. Default: forever. */
  staleMs?: number;
  /** How many keys without a subscriber are kept; the least recently used go first. Default 32. */
  keep?: number;
  /** Default: structural (`replaceEqualDeep`), so equal data keeps its identity. */
  equal?: (a: T, b: T) => boolean;
}

/** The state of a key that was never fetched, and of `useResource(r, null)`. */
export const IDLE: ResourceState<never> = Object.freeze({
  data: undefined,
  error: undefined,
  status: 'idle',
  stale: false,
});

/** `IDLE` as `useResource` returns it: one frozen object for a null key and a key never fetched. */
export const IDLE_SHOWN: ShownState<never> = Object.freeze({ ...IDLE, placeholder: false });

/**
 * What `useResource` shows for the key `id`. With `previous` (`keepPrevious`):
 * while the key has no data yet (its fetch not begun included: a component
 * renders once before subscribing begins it), the data last shown under
 * another key stays, flagged as a placeholder. Never once the key's read failed (the other key's
 * data would read as this one's answer), and never the same key's own earlier
 * data: after a `clear`, a key shows nothing until it has loaded again.
 */
export function shown<T>(
  state: ResourceState<T>,
  id: string,
  previous?: { id: string; data: T },
): ShownState<T> {
  if (state.data === undefined && state.status !== 'error' && previous && previous.id !== id) {
    return { ...state, data: previous.data, placeholder: true };
  }
  if (state === IDLE) return IDLE_SHOWN;
  return { ...state, placeholder: false };
}

interface Entry<K, T extends Loaded> {
  key: K;
  state: ResourceState<T>;
  listeners: Set<() => void>;
  generation: Generation;
  flight: Promise<T> | null;
  fetchedAt: number;
  subscribe: (listener: () => void) => Unsubscribe;
}

/** Every resource's cache, for the dev memory log's count (resources live as long as the page). */
const caches = new Set<ReadonlyMap<string, unknown>>();

/** How many keys every resource holds, subscribed or kept (the dev memory log). */
export function resourceEntryCount(): number {
  let n = 0;
  for (const cache of caches) n += cache.size;
  return n;
}

export function createResource<K, T extends Loaded>(
  options: ResourceOptions<K, T>,
): Resource<K, T> {
  const { name, staleMs = Infinity, keep = 32 } = options;
  /** In use order: the least recently used first. */
  const entries = new Map<string, Entry<K, T>>();
  caches.add(entries);
  const watchers = new Set<(key: K, state: ResourceState<T>, before: ResourceState<T>) => void>();

  function entryOf(key: K): Entry<K, T> {
    const id = options.key(key);
    const known = entries.get(id);
    if (known) {
      // Touch: the most recently used sits last.
      entries.delete(id);
      entries.set(id, known);
      return known;
    }
    const entry: Entry<K, T> = {
      key,
      state: IDLE,
      listeners: new Set(),
      generation: createGeneration(),
      flight: null,
      fetchedAt: -Infinity,
      subscribe: (listener) => subscribe(entry, listener),
    };
    entries.set(id, entry);
    return entry;
  }

  /** `entryOf` for a caller that does not subscribe: the key takes one of the `keep` places. */
  function unheld(key: K): Entry<K, T> {
    const entry = entryOf(key);
    evict(entry);
    return entry;
  }

  /** Drop the least recently used keys nobody subscribes to, beyond `keep`. `spare` is the one in hand. */
  function evict(spare?: Entry<K, T>): void {
    let idle = 0;
    for (const entry of entries.values()) if (entry.listeners.size === 0) idle++;
    for (const [id, entry] of entries) {
      if (idle <= keep) return;
      if (entry.listeners.size > 0 || entry === spare) continue;
      entry.generation.end();
      entries.delete(id);
      idle--;
    }
  }

  /**
   * `evict`, a microtask after a key's last subscriber lets go: React lets go
   * and takes hold again in one commit (a StrictMode remount, a subscribe
   * function that changed), so a key released now may be held again by then.
   * Evicting at once would abort its fetch and hand the next subscribe a new
   * entry, whose subscribe function is another, which React subscribes to
   * again: with `keep: 0`, forever. Releases in one task share one pass.
   */
  let evictQueued = false;
  function scheduleEvict(): void {
    if (evictQueued) return;
    evictQueued = true;
    queueMicrotask(() => {
      evictQueued = false;
      evict();
    });
  }

  function write(entry: Entry<K, T>, next: Partial<ResourceState<T>>): void {
    const state = { ...entry.state, ...next };
    const keys = Object.keys(state) as Array<keyof ResourceState<T>>;
    if (keys.every((k) => Object.is(state[k], entry.state[k]))) return;
    const before = entry.state;
    entry.state = state;
    for (const listener of [...entry.listeners]) listener();
    for (const watcher of [...watchers]) watcher(entry.key, state, before);
  }

  function land(entry: Entry<K, T>, incoming: T): T {
    const had = entry.state.data;
    const data =
      had === undefined
        ? incoming
        : options.equal
          ? options.equal(had, incoming)
            ? had
            : incoming
          : replaceEqualDeep(had, incoming);
    entry.flight = null;
    entry.fetchedAt = Date.now();
    write(entry, { data, error: undefined, status: 'ready', stale: false });
    return data;
  }

  function start(entry: Entry<K, T>, fetch: Fetch<K, T>): Promise<T> {
    const token = entry.generation.begin();
    const superseded = () => abortError(`${name}: superseded`);
    const flight: Promise<T> = (async () => fetch(entry.key, token.signal))().then(
      (data) => {
        if (!token.current) throw superseded();
        return land(entry, data);
      },
      (error: unknown) => {
        if (!token.current) throw superseded();
        entry.flight = null;
        write(entry, { error, status: 'error', stale: entry.state.data !== undefined });
        throw error;
      },
    );
    // The state carries the failure; a caller who awaits still gets the throw.
    flight.catch((err: unknown) => caught('resource.fetch', err));
    entry.flight = flight;
    if (entry.state.data === undefined) write(entry, { status: 'loading' });
    return flight;
  }

  function ensure(entry: Entry<K, T>): Promise<T> {
    if (entry.flight) return entry.flight;
    const { status, stale, data } = entry.state;
    const fresh = status === 'ready' && !stale && Date.now() - entry.fetchedAt < staleMs;
    return fresh ? Promise.resolve(data as T) : start(entry, options.fetch);
  }

  function subscribe(entry: Entry<K, T>, listener: () => void): Unsubscribe {
    // Each call is its own subscription, even with a listener seen before.
    const mine = () => listener();
    // An entry evicted since `subscriberFor` handed this out comes back.
    const held = entries.get(options.key(entry.key)) === entry ? entry : entryOf(entry.key);
    const first = held.listeners.size === 0;
    held.listeners.add(mine);
    if (first) void ensure(held);
    return () => {
      if (held.listeners.delete(mine) && held.listeners.size === 0) scheduleEvict();
    };
  }

  function matching(match: Match<K> | undefined): Array<Entry<K, T>> {
    if (match === undefined) return [...entries.values()];
    if (typeof match === 'function') {
      const test = match as (key: K) => boolean;
      return [...entries.values()].filter((entry) => test(entry.key));
    }
    const entry = entries.get(options.key(match));
    return entry ? [entry] : [];
  }

  return {
    get: (key) => entries.get(options.key(key))?.state ?? IDLE,
    ensure: (key) => ensure(unheld(key)),
    refresh: (key, via) => start(unheld(key), via ?? options.fetch),

    invalidate(match) {
      for (const entry of matching(match)) {
        entry.generation.end();
        entry.flight = null;
        entry.fetchedAt = -Infinity;
        if (entry.state.data !== undefined) write(entry, { stale: true });
        if (entry.listeners.size > 0) void start(entry, options.fetch);
        else if (entry.state.status === 'loading') write(entry, { status: 'idle' });
      }
    },

    set(key, data) {
      const entry = unheld(key);
      entry.generation.end();
      land(entry, data);
    },

    fetching: (key) => entries.get(options.key(key))?.flight != null,

    subscribe: (key, listener) => subscribe(entryOf(key), listener),
    // Render calls this: no eviction here, or a list longer than `keep` would
    // drop cached rows before they could subscribe.
    subscriberFor: (key) => entryOf(key).subscribe,
    id: options.key,

    watch(listener) {
      // Each call is its own subscription, even with a listener seen before.
      const mine: typeof listener = (...args) => listener(...args);
      watchers.add(mine);
      return () => void watchers.delete(mine);
    },

    keys: (match) => matching(match).map((entry) => entry.key),
    subscribed: (key) => (entries.get(options.key(key))?.listeners.size ?? 0) > 0,

    clear(match) {
      for (const entry of matching(match)) {
        entry.generation.end();
        entry.flight = null;
        entry.fetchedAt = -Infinity;
        if (entry.listeners.size === 0) {
          entries.delete(options.key(entry.key));
          continue;
        }
        // Silently back to nothing: `start` then says `loading`, in one notification.
        entry.state = IDLE;
        void start(entry, options.fetch);
      }
    },
  };
}
