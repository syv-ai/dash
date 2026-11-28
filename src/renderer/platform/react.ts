/**
 * The platform primitives as hooks. Thin on purpose: the rules live in
 * `resource.ts`, `watch.ts` and `clock.ts`, where Node tests reach them. One
 * of the few files where a React effect is allowed (D10).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clock } from './clock';
import type { Command, CommandMap, CommandRegistry } from './commands';
import {
  IDLE,
  IDLE_SHOWN,
  shown,
  type Loaded,
  type Resource,
  type ResourceState,
  type ShownState,
} from './resource';
import type { Watch } from './watch';

const subscribeToNothing = () => () => {};

/**
 * Read a resource's key, fetching it if needed. A null key reads the frozen
 * idle state and fetches nothing.
 *
 * `keepPrevious`: while the new key has no data yet, the data last shown
 * under another key stays, with `placeholder: true`. Use it where a blank
 * frame between keys would flicker and the old data is harmless (file content,
 * a commit page); leave it off where the old data under the new key is the
 * bug (anything acted on).
 */
export function useResource<K, T extends Loaded>(
  resource: Resource<K, T>,
  key: K | null,
  options: { keepPrevious?: boolean } = {},
): ShownState<T> {
  const state = useSyncExternalStore<ResourceState<T>>(
    key === null ? subscribeToNothing : resource.subscriberFor(key),
    () => (key === null ? IDLE : resource.get(key)),
  );
  const id = key === null ? null : resource.id(key);
  const keep = options.keepPrevious === true;
  // The data last shown, with the key it belongs to. Derived state, set while
  // rendering: no effect, no frame with the wrong data.
  const [previous, setPrevious] = useState<{ id: string; data: T }>();
  if (keep && id !== null && state.data !== undefined) {
    if (previous?.id !== id || previous.data !== state.data) setPrevious({ id, data: state.data });
  }
  return useMemo(
    () => (id === null ? IDLE_SHOWN : shown(state, id, keep ? previous : undefined)),
    [id, state, keep, previous],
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

/**
 * Register `command` under `id` in `registry` while the component is mounted.
 * The latest render's `run` and `enabled` are called, so they may close over
 * props and state; the registration itself happens once per id.
 */
export function useCommand<M extends CommandMap<M>, K extends keyof M>(
  registry: CommandRegistry<M>,
  id: K,
  command: Command<M[K]>,
): void {
  const latest = useRef(command);
  useLayoutEffect(() => {
    latest.current = command;
  });
  useEffect(
    () =>
      registry.register(id, {
        run: (...args) => latest.current.run(...args),
        enabled: () => latest.current.enabled?.() ?? true,
      }),
    [registry, id],
  );
}

/**
 * Whether this window loaded less than `windowMs` ago (app start or a
 * reload). It turns false once, on time, and stays false: the deadline for
 * a placeholder whose value may never come (a skeleton must not pulse for
 * good).
 */
export function useStartupWindow(windowMs: number): boolean {
  const [open, setOpen] = useState(() => performance.now() < windowMs);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setOpen(false), Math.max(0, windowMs - performance.now()));
    return () => clearTimeout(timer);
  }, [open, windowMs]);
  return open;
}
