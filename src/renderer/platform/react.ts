/**
 * The platform primitives as hooks. Thin on purpose: the rules live in
 * `resource.ts`, `watch.ts` and `clock.ts`, where Node tests reach them. One
 * of the few files where a React effect is allowed: stores own side effects,
 * and these hooks only tie a primitive to a component's life.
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
import { isSuperseded, problemOf, type Problem } from './ipc';
import { SEARCH_MIN_CHARS } from '@shared/search';

const subscribeToNothing = () => () => {};

/**
 * Read a resource's key, fetching it if needed; a null key fetches nothing.
 * `keepPrevious` keeps the last key's data (`placeholder: true`) until the new
 * key has some: for a blank frame that would flicker over harmless old data
 * (file content), never for data that is acted on.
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

/**
 * `value` once it has held still for `ms`: what a search box sends main, so
 * a word typed fast asks once. A change back to the value shown cancels the
 * wait.
 */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(value, settled)) return;
    return clock.after(ms, () => setSettled(value));
  }, [value, settled, ms]);
  return settled;
}

/** How long a search box's text holds still before main is asked. */
export const SEARCH_SETTLE_MS = 200;

/** What a view shows of a search main runs: its answer, and whether one runs. */
export interface SearchState<T> {
  data: T | undefined;
  /** `data` answers an earlier query than the one typed (the next is still
   *  settling or running): a view refines it to the typed query, never shows it as is. */
  placeholder: boolean;
  busy: boolean;
  /** Why the search for the typed query failed, so a failure never reads as
   *  no matches; undefined otherwise, a search a newer one replaced included. */
  error: unknown;
}

/** Why a search failed, with `what` it searched, as a view says it; null while it hasn't. */
export function searchFailure(
  state: Pick<SearchState<unknown>, 'error'>,
  what: string,
): (Problem & { what: string }) | null {
  return state.error === undefined ? null : { what, ...problemOf(state.error) };
}

/**
 * A search's state from its resource read: `asked` while a key is asked,
 * `waiting` while the typed query has yet to settle into one.
 * @internal Exported for its test.
 */
export function searchState<T>(
  read: ShownState<T>,
  asked: boolean,
  waiting: boolean,
): SearchState<T> {
  if (!asked) return { data: undefined, placeholder: false, busy: waiting, error: undefined };
  // `idle`: asked in this render, its fetch begun once the component has subscribed.
  const running = read.status === 'idle' || read.status === 'loading' || read.placeholder;
  return {
    data: read.data,
    placeholder: read.data !== undefined && (waiting || read.placeholder),
    busy: waiting || running,
    error:
      read.status === 'error' && !waiting && !isSuperseded(read.error) ? read.error : undefined,
  };
}

/**
 * A search main runs for what a box holds: asked once the text has held
 * still, from `SEARCH_MIN_CHARS`, under the key `keyOf` makes of it (null:
 * not now), each answer kept under its query so typing back shows it at once.
 */
export function useSearch<K, T extends Loaded>(
  resource: Resource<K, T>,
  query: string,
  keyOf: (query: string) => K | null,
): SearchState<T> {
  const typed = query.trim();
  const settled = useSettled(typed, SEARCH_SETTLE_MS);
  const key = settled.length >= SEARCH_MIN_CHARS ? keyOf(settled) : null;
  const read = useResource(resource, key, { keepPrevious: true });
  const waiting = typed.length >= SEARCH_MIN_CHARS && settled !== typed && keyOf(typed) !== null;
  return searchState(read, key !== null, waiting);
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

/** Whether the time `at` (epoch ms) has come; false for null. Re-renders once,
 *  at `at`, rather than ticking towards it. */
export function usePassed(at: number | null): boolean {
  const [passed, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (at === null) return;
    return clock.after(Math.max(0, at - clock.now()), () => setPassed(at));
  }, [at]);
  return at !== null && passed === at;
}

/**
 * Whether this window loaded less than `windowMs` ago; it turns false once, on
 * time: the deadline for a placeholder whose value may never come.
 */
export function useStartupWindow(windowMs: number): boolean {
  const [open, setOpen] = useState(() => closesIn(windowMs, performance.now()) !== null);
  useEffect(() => {
    if (!open) return;
    return clock.after(closesIn(windowMs, performance.now()) ?? 0, () => setOpen(false));
  }, [open, windowMs]);
  return open;
}

/**
 * How long a window of `windowMs` from load is still open at `now` (ms since
 * load); null once it has closed, when nothing is left to wait for.
 * @internal Test seam: startupWindow.test.ts checks the deadline without React.
 */
export function closesIn(windowMs: number, now: number): number | null {
  return now < windowMs ? windowMs - now : null;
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

/** The time now (epoch ms), read again as each minute turns (`clock.everyMinute`), for text that counts down in minutes ("in 3h 12m"). */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => clock.everyMinute(() => setNow(clock.now())), []);
  return now;
}

/**
 * Pass `value` to `report` once it has held for `settleMs` and differs from the
 * last one passed, so a state gone through mid-ease isn't counted; the first is
 * the baseline.
 */
export function useSettledReport<T extends string>(
  value: T,
  report: (value: T) => void,
  settleMs = 1_000,
): void {
  const reported = useRef(value);
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    if (value === reported.current) return;
    return clock.after(settleMs, () => {
      reported.current = value;
      reportRef.current(value);
    });
  }, [value, settleMs]);
}

/**
 * Pass what is on show to `report` once it has been for a second with the window
 * in front, and again on each UTC day it still is; null is nothing on show.
 */
export function useDailyReport<T extends string>(
  value: T | null,
  report: (value: T) => void,
): void {
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    if (value === null) return;
    let reportedOn: string | null = null;
    let cancel = () => {};
    const look = () => {
      cancel();
      if (!document.hasFocus() || reportedOn === utcDay()) return;
      cancel = clock.after(1_000, () => {
        if (!document.hasFocus()) return;
        reportedOn = utcDay();
        reportRef.current(value);
      });
    };
    look();
    window.addEventListener('focus', look);
    const stopTicks = clock.every(60_000, look);
    return () => {
      cancel();
      stopTicks();
      window.removeEventListener('focus', look);
    };
  }, [value]);
}

/** The day telemetry counts by, as main's `today`. */
const utcDay = () => new Date(clock.now()).toISOString().slice(0, 10);
