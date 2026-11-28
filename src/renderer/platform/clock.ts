/**
 * The renderer's timers. Everything that ticks subscribes here, so there is
 * one timer per period however many readers it has, and one rule for what a
 * timer does while nobody is looking.
 *
 * Built on `setInterval`, `setTimeout` and `Date.now`, so a test drives it
 * with vitest's fake timers; there is no test setter.
 */
import type { Unsubscribe } from './bus';

export interface EveryOptions {
  /**
   * When the ticks hold back:
   * - `'hidden'` (default): while the window is hidden (minimised, covered);
   * - `'unfocused'`: also while another app is in front, for work that costs
   *   (a poll) and that nobody reads from the background;
   * - `'never'`.
   * A tick held back is not lost: the reader runs once when the window is back.
   */
  pauseWhen?: 'hidden' | 'unfocused' | 'never';
}

export interface Clock {
  now(): number;
  /** Run `fn` every `periodMs`. Readers of one period share one timer, so they tick together. */
  every(periodMs: number, fn: () => void, options?: EveryOptions): Unsubscribe;
  /** Run `fn` once after `delayMs`, unless cancelled first. */
  after(delayMs: number, fn: () => void): Unsubscribe;
}

/** What the clock reads of the window: the browser's, or a test's. */
export interface WindowActivity {
  visible(): boolean;
  focused(): boolean;
  /** Subscribe to either changing. */
  onChange(listener: () => void): Unsubscribe;
}

interface Reader {
  fn: () => void;
  pauseWhen: NonNullable<EveryOptions['pauseWhen']>;
  /** A tick came while this reader was paused. */
  missed: boolean;
}

export function createClock(activity: WindowActivity): Clock {
  const periods = new Map<number, { timer: ReturnType<typeof setInterval>; readers: Set<Reader> }>();
  let stopWatchingWindow: Unsubscribe | null = null;

  const paused = ({ pauseWhen }: Reader) =>
    pauseWhen !== 'never' &&
    (!activity.visible() || (pauseWhen === 'unfocused' && !activity.focused()));

  /** One reader throwing does not stop the others on its timer. */
  function run(reader: Reader): void {
    reader.missed = false;
    try {
      reader.fn();
    } catch (error) {
      console.error('[clock] a reader threw', error);
    }
  }

  function tick(readers: Set<Reader>): void {
    for (const reader of [...readers]) {
      if (paused(reader)) reader.missed = true;
      else run(reader);
    }
  }

  function catchUp(): void {
    for (const { readers } of [...periods.values()]) {
      for (const reader of [...readers]) if (reader.missed && !paused(reader)) run(reader);
    }
  }

  return {
    now: () => Date.now(),

    every(periodMs, fn, options = {}) {
      const reader: Reader = { fn, pauseWhen: options.pauseWhen ?? 'hidden', missed: false };
      let period = periods.get(periodMs);
      if (!period) {
        const readers = new Set<Reader>();
        period = { readers, timer: setInterval(() => tick(readers), periodMs) };
        periods.set(periodMs, period);
      }
      period.readers.add(reader);
      stopWatchingWindow ??= activity.onChange(catchUp);

      const { readers, timer } = period;
      return () => {
        if (!readers.delete(reader) || readers.size > 0) return;
        clearInterval(timer);
        periods.delete(periodMs);
        if (periods.size > 0) return;
        stopWatchingWindow?.();
        stopWatchingWindow = null;
      };
    },

    after(delayMs, fn) {
      const timer = setTimeout(fn, delayMs);
      return () => clearTimeout(timer);
    },
  };
}

/** The real window, read at call time; a run without one (a Node test) counts as in front. */
const windowActivity: WindowActivity = {
  visible: () => typeof document === 'undefined' || !document.hidden,
  focused: () => typeof document === 'undefined' || document.hasFocus(),
  onChange(listener) {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
    window.addEventListener('focus', listener);
    window.addEventListener('blur', listener);
    document.addEventListener('visibilitychange', listener);
    return () => {
      window.removeEventListener('focus', listener);
      window.removeEventListener('blur', listener);
      document.removeEventListener('visibilitychange', listener);
    };
  },
};

export const clock: Clock = createClock(windowActivity);
