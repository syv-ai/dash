import * as React from 'react';
import { observeSize } from './observeSize';

/**
 * The first of `densities` (widest first) whose natural width fits
 * `available`, or null when none does; `needs` holds their natural widths,
 * in that order.
 */
export function firstFitting<D>(
  available: number,
  needs: readonly number[],
  densities: readonly D[],
): D | null {
  // Half a pixel of slack: layout widths are fractional, client widths not.
  return densities.find((_, i) => (needs[i] ?? Infinity) <= available + 0.5) ?? null;
}

/**
 * Fits a row of options to its width: `sizerRef`'s children are invisible
 * copies of the row, one per measured density, widest first; `rootRef` is the
 * room it has. `pick` turns the room and the copies' widths into a density.
 * Re-measures as either resizes. `needs`: the copies' natural widths, rounded
 * up (empty until measured); `onNeeds` hears them, 1px over, as they change,
 * from the measurement itself, so a host that keeps room for the row needs no effect.
 */
export function useFittedDensity<D>(
  pick: (available: number, needs: readonly number[]) => D,
  initial: D,
  /** Re-observes the copies when it changes (their number, say). */
  rowsKey: unknown,
  onNeeds?: (needs: readonly number[]) => void,
) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const sizerRef = React.useRef<HTMLDivElement>(null);
  const [density, setDensity] = React.useState<D>(initial);
  const [needs, setNeeds] = React.useState<readonly number[]>([]);
  const pickRef = React.useRef(pick);
  pickRef.current = pick;
  const onNeedsRef = React.useRef(onNeeds);
  onNeedsRef.current = onNeeds;

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    const sizer = sizerRef.current;
    if (!root || !sizer) return;
    // What `onNeeds` last heard: each mount reports its first measure.
    let reported: readonly number[] = [];
    const fit = () => {
      // Not rendered (a hidden ancestor, e.g. the collapsed task sidebar):
      // every copy measures 0, which would report a least width of nothing
      // and feed back into its host's layout. Keep the last real measure.
      // Nor one not yet laid out at its width (a panel's first frame, before
      // its size is restored, is 0 wide): that picks the floor, and the row
      // pops to its real density a frame later.
      if (root.getClientRects().length === 0 || root.clientWidth === 0) return;
      // Rects are scaled by any transform above (a dialog's scale-in), and
      // `clientWidth` isn't: unscale them, or a row measured mid-animation
      // reads too narrow and truncates for good (no resize follows).
      const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
      const widths = Array.from(
        sizer.children,
        (row) => row.getBoundingClientRect().width / (scale || 1),
      );
      const rounded = widths.map(Math.ceil);
      const same = (was: readonly number[]) =>
        was.length === rounded.length && was.every((w, i) => w === rounded[i]);
      setNeeds((was) => (same(was) ? was : rounded));
      // A copy's subpixel width shifts by a hair as the row moves (its left
      // edge lands on another fraction), and its ceiling ticks by 1px. Hosts
      // turn the report into a panel's min size, and react-resizable-panels
      // drops a drag in progress whenever a constraint changes: the report
      // carries 1px of headroom and changes only when a width leaves it.
      const roomy = (was: readonly number[]) =>
        was.length === rounded.length &&
        was.every((w, i) => w - 1 <= rounded[i]! && rounded[i]! <= w);
      if (!roomy(reported)) {
        reported = rounded.map((w) => w + 1);
        onNeedsRef.current?.(reported);
      }
      setDensity(pickRef.current(root.clientWidth, widths));
    };
    fit();
    const offs = [root, ...sizer.children].map((el) => observeSize(el, fit, { immediate: false }));
    return () => offs.forEach((off) => off());
  }, [rowsKey]);

  return { rootRef, sizerRef, density, needs };
}
