/**
 * The platform primitives as hooks. Thin on purpose: the rules live in
 * `resource.ts` and `watch.ts`, where Node tests reach them. One of the few
 * files where a React effect is allowed (D10).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { clock } from './clock';
import { IDLE, withPrevious, type Resource, type ResourceState } from './resource';
import type { Watch } from './watch';

const subscribeToNothing = () => () => {};

/**
 * Read a resource's key, fetching it if needed. A null key reads the frozen
 * idle state and fetches nothing.
 *
 * `keepPrevious`: while the new key has no data yet, the data last shown stays,
 * with `placeholder: true`. Use it where a blank frame between keys would
 * flicker and the old data is harmless (file content, a commit page); leave it
 * off where the old data under the new key is the bug (anything acted on).
 */
export function useResource<K, T>(
  resource: Resource<K, T>,
  key: K | null,
  options: { keepPrevious?: boolean } = {},
): ResourceState<T> {
  const state = useSyncExternalStore<ResourceState<T>>(
    key === null ? subscribeToNothing : resource.subscriberFor(key),
    () => (key === null ? IDLE : resource.get(key)),
  );
  const keep = options.keepPrevious === true && key !== null;
  const [previous, setPrevious] = useState<T | undefined>(undefined);
  // Derived state, set while rendering: no effect, no frame with the wrong data.
  if (keep && state.data !== undefined && state.data !== previous) setPrevious(state.data);
  return useMemo(
    () => (keep ? withPrevious(state, previous) : state),
    [keep, state, previous],
  );
}

/** Hold one reference to `watch`'s key while mounted with it. */
export function useWatch<K>(watch: Watch<K>, key: K | null): void {
  // The key by value: an object key built in render must not re-acquire.
  const id = key === null ? null : JSON.stringify(key);
  useEffect(() => {
    if (key === null) return;
    return watch.acquire(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `id` stands for `key`
  }, [watch, id]);
}

/** The time now (epoch ms), read again every `periodMs` while the window shows. */
export function useNow(periodMs: number): number {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => clock.every(periodMs, () => setNow(clock.now())), [periodMs]);
  return now;
}
