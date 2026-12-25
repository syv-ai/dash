/**
 * The renderer's timers. Everything that ticks subscribes here, so there is
 * one timer per period however many readers it has, and one rule for what a
 * timer does while nobody is looking.
 *
 * Built on `setInterval`, `setTimeout` and `Date.now`, so a test drives it
 * with vitest's fake timers; there is no test setter.
 */
import type { Unsubscribe } from './bus';
import { caught } from '@shared/caught';

export interface EveryOptions {
  /**
   * When the ticks hold back:
   * - `'hidden'` (default): while the window is hidden (minimised, covered);
   * - `'unfocused'`: also while another app is in front, for work that costs
   *   (a poll) and that nobody reads from the background;
   * - `'never'`.
   * A tick held back is not lost: the reader runs once when the window is
   * back. If that catch-up falls in the second half of the period, it stands
   * in for the tick that follows, so the reader never runs twice in a moment.
   */
  pauseWhen?: 'hidden' | 'unfocused' | 'never';
}

export interface Clock {
  now(): number;
  /**
   * Run `fn` every `periodMs`. Readers of one period share one timer, so they
   * tick together: a reader that joins gets its first tick with the others,
   * which may be any time up to a period away, not a full period after it joined.
   */
  every(periodMs: number, fn: () => void, options?: EveryOptions): Unsubscribe;
  /** Run `fn` once after `delayMs`, unless cancelled first. */
  after(delayMs: number, fn: () => void): Unsubscribe;
  /**
   * Run `fn` as each wall-clock minute turns, not every 60 s from the call, so
   * text that counts down in minutes stays in step with the clock it is read against.
   */
  everyMinute(fn: () => void): Unsubscribe;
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
  /** When it last caught up on a missed tick, until the next tick has looked at it. */
  caughtUpAt: number | null;
}

export function createClock(activity: WindowActivity): Clock {
  const periods = new Map<
    number,
    { timer: ReturnType<typeof setInterval>; readers: Set<Reader> }
  >();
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
      caught('clock.reader', error, 'a reader threw');
    }
  }

  function tick(readers: Set<Reader>, periodMs: number): void {
    // A copy, so a reader may subscribe or unsubscribe; one removed before its turn does not run.
    for (const reader of [...readers]) {
      if (!readers.has(reader)) continue;
      const caughtUpAt = reader.caughtUpAt;
      reader.caughtUpAt = null;
      if (paused(reader)) reader.missed = true;
      else if (caughtUpAt === null || Date.now() - caughtUpAt >= periodMs / 2) run(reader);
    }
  }

  function catchUp(): void {
    for (const { readers } of [...periods.values()]) {
      for (const reader of [...readers]) {
        if (!readers.has(reader) || !reader.missed || paused(reader)) continue;
        reader.caughtUpAt = Date.now();
        run(reader);
      }
    }
  }

  return {
    now: () => Date.now(),

    every(periodMs, fn, options = {}) {
      const reader: Reader = {
        fn,
        pauseWhen: options.pauseWhen ?? 'hidden',
        missed: false,
        caughtUpAt: null,
      };
      let period = periods.get(periodMs);
      if (!period) {
        const readers = new Set<Reader>();
        period = { readers, timer: setInterval(() => tick(readers, periodMs), periodMs) };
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

    everyMinute(fn) {
      let timer: ReturnType<typeof setTimeout>;
      const schedule = () => {
        timer = setTimeout(
          () => {
            schedule();
            fn();
          },
          60_000 - (Date.now() % 60_000),
        );
      };
      schedule();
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
