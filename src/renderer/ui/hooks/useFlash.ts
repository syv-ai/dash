import * as React from 'react';
import { MOTION_MS } from '@renderer/lib/motion';

/** The timer functions a flash runs on; tests pass fakes. */
export interface FlashTimers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const GLOBAL_TIMERS: FlashTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface Flash {
  /** Turns on, and off again `ms` later; a second flash restarts the wait. */
  flash: () => void;
  /** Clears a pending turn-off. */
  dispose: () => void;
}

/** A flag that turns on for `ms`, reported through `onChange`. No React. */
export function createFlash(
  ms: number,
  onChange: (on: boolean) => void,
  timers: FlashTimers = GLOBAL_TIMERS,
): Flash {
  let pending: unknown = null;
  return {
    flash() {
      if (pending !== null) timers.clear(pending);
      else onChange(true);
      pending = timers.set(() => {
        pending = null;
        onChange(false);
      }, ms);
    },
    dispose() {
      if (pending === null) return;
      timers.clear(pending);
      pending = null;
    },
  };
}

/**
 * A moment's "done" mark, like a copy button's check: `flash()` turns `on`
 * for `ms` (read once, at mount). The timer is cleared on unmount.
 */
export function useFlash(ms: number = MOTION_MS.slow * 3): [on: boolean, flash: () => void] {
  const [on, setOn] = React.useState(false);
  const [flash] = React.useState(() => createFlash(ms, setOn));
  React.useEffect(() => () => flash.dispose(), [flash]);
  return [on, flash.flash];
}
