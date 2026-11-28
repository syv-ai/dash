/**
 * A ref-counted subscription to something that must be started and stopped:
 * a main-side watch, a poll. The first holder of a key starts it, the last
 * one leaving stops it.
 *
 * What it guarantees:
 * - `start` and its stop alternate strictly per key, however acquires and
 *   releases interleave with an async `start`.
 * - A release before an async `start` resolves runs the stop as soon as it does.
 * - The stop never runs in the tick of the last release: it waits a macrotask
 *   at least (`lingerMs` more if set), and a re-acquire before then cancels it.
 *   So React StrictMode's mount, unmount, mount starts once and stops nothing.
 * - A `Release` is idempotent.
 * - A `start` that fails is reported (`reportError`) and leaves its holders
 *   unwatched; the next acquire of the key tries again.
 */
import { reportError } from '../lib/telemetry';

export type Release = () => void;

export interface Watch<K> {
  acquire(key: K): Release;
  /** How many holders the key has. */
  count(key: K): number;
}

export interface WatchOptions<K> {
  key: (key: K) => string;
  /** Runs on 0 → 1. What it returns (or resolves) is the stop. */
  start: (key: K) => void | Release | Promise<void | Release>;
  /** Extra delay before the stop after 1 → 0. Default 0. */
  lingerMs?: number;
}

interface Slot<K> {
  key: K;
  holders: number;
  /** The pending stop after the last release. */
  leaving: ReturnType<typeof setTimeout> | null;
  phase: 'stopped' | 'starting' | 'started';
  stop: void | Release;
}

export function createWatch<K>(options: WatchOptions<K>): Watch<K> {
  const { lingerMs = 0 } = options;
  const slots = new Map<string, Slot<K>>();

  /** Bring the slot's phase to what its holders want. An async start in flight calls this again when it settles. */
  function settle(id: string, slot: Slot<K>): void {
    if (slot.phase === 'starting') return;
    const wanted = slot.holders > 0 || slot.leaving !== null;

    if (wanted && slot.phase === 'stopped') {
      const failed = (error: unknown) => {
        slot.phase = 'stopped';
        console.error('[watch] start failed', error);
        reportError('window', error);
        if (slot.holders === 0 && slot.leaving === null) slots.delete(id);
      };
      slot.phase = 'starting';
      let started: void | Release | Promise<void | Release>;
      try {
        started = options.start(slot.key);
      } catch (error) {
        return failed(error);
      }
      if (!(started instanceof Promise)) {
        slot.stop = started;
        slot.phase = 'started';
        return;
      }
      started.then((stop) => {
        slot.stop = stop;
        slot.phase = 'started';
        settle(id, slot);
      }, failed);
      return;
    }

    if (!wanted && slot.phase === 'started') {
      const stop = slot.stop;
      slot.stop = undefined;
      slot.phase = 'stopped';
      try {
        stop?.();
      } catch (error) {
        console.error('[watch] stop failed', error);
      }
    }
    if (!wanted && slot.phase === 'stopped') slots.delete(id);
  }

  return {
    acquire(key) {
      const id = options.key(key);
      let slot = slots.get(id);
      if (!slot) {
        slot = { key, holders: 0, leaving: null, phase: 'stopped', stop: undefined };
        slots.set(id, slot);
      }
      const held = slot;
      held.holders++;
      if (held.leaving !== null) {
        clearTimeout(held.leaving);
        held.leaving = null;
      }
      settle(id, held);

      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--held.holders > 0) return;
        held.leaving = setTimeout(() => {
          held.leaving = null;
          settle(id, held);
        }, lingerMs);
      };
    },

    count: (key) => slots.get(options.key(key))?.holders ?? 0,
  };
}
