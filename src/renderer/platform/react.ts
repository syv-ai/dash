/**
 * The platform primitives as hooks. Thin on purpose: the rules live in
 * `resource.ts`, `watch.ts` and `clock.ts`, where Node tests reach them. One
 * of the few files where a React effect is allowed (D10).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clock } from './clock';
import { attachToastHost, type ToastHost } from './toast';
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
  // Held with its id, replaced while rendering only when the id changes.
  const [held, setHeld] = useState({ id, key });
  if (held.id !== id) setHeld({ id, key });
  useEffect(() => {
    if (held.key === null) return;
    return watch.acquire(held.key);
  }, [watch, held]);
}

/** The time now (epoch ms), read again every `periodMs` while the window shows. */
export function useNow(periodMs: number): number {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => clock.every(periodMs, () => setNow(clock.now())), [periodMs]);
  return now;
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

/**
 * Attach `draw` as the toast queue's host while mounted (`attachToastHost`).
 * Call it in the component that renders the toaster: a child's effects run
 * first, so the toaster has subscribed before the toasts raised earlier
 * reach `draw`. Attached once: each toast goes to the latest `draw`, so a
 * caller need not keep it stable.
 */
export function useToastHost(draw: ToastHost): void {
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => attachToastHost((command) => drawRef.current(command)), []);
}
