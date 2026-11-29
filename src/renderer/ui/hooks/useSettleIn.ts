import * as React from 'react';
import { EASE, MOTION_MS, reducedMotion } from '@renderer/lib';
import { useLatest } from './useLatest';

/**
 * Settles `ref`'s element in place each time `key` changes (and at mount with
 * a key): its opacity eases up from `from`, calm and eased out, never from
 * clear (a blink) and never with a move. It only animates the element, so
 * whatever it holds stays mounted. A null key shows at once. Before the
 * paint, so the new content never shows a frame at full opacity first.
 */
export function useSettleIn(
  ref: React.RefObject<HTMLElement | null>,
  key: string | number | null,
  from: number,
): void {
  // Only a new key settles, not a new `from`.
  const latestFrom = useLatest(from);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (key === null || !el || reducedMotion()) return;
    el.getAnimations().forEach((a) => a.cancel());
    el.animate([{ opacity: latestFrom.current }, { opacity: 1 }], {
      duration: MOTION_MS.calm,
      easing: EASE.settle,
    });
  }, [ref, latestFrom, key]);
}
