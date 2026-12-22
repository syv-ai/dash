import { LEFT_SIDEBAR_MAX_PCT, MAIN_MIN_PX, type ShellRoom } from './shellFit';

/** What the shell's group reports as a change of its layout completes. */
export interface ShellReport {
  /** The panels it lays out: the library keeps a layout per set of them. */
  set: string;
  /** The app sidebar's share (%) as last asked for, which a narrow window or
   *  another panel's least width clamps without changing. */
  asked: number;
  /** Its share as it shows. */
  shown: number;
  /** The task sidebar's share as it shows; 0 with none. */
  inspectorShown: number;
  /** Whether Dash asked for the change, not the person. */
  dashAsked: boolean;
  /** Whether the app sidebar rests on its rail. */
  collapsed: boolean;
}

/** Whether two shares are one, at the panel library's precision. */
const samePct = (a: number, b: number) => Math.abs(a - b) <= 0.001;

/**
 * The app sidebar's one width: the share of the shell (%) the person last gave
 * it while it was open, over every set of panels. Not theirs: what Dash asks
 * for, which the window may clamp; a set's first report, the library's own
 * stored layout for it; the share asked before, which the library fits to the
 * window; a share the sidebar already showed, which an ask for another panel
 * only took down as it was; and the room a widened task sidebar takes from it.
 * On its rail it has no width to keep. `kept` null: none kept yet, and the
 * layout the library restores for a set is taken, the first that has it open.
 */
export function createLeftWidth(kept: number | null) {
  let last: ShellReport | null = null;
  const seen = new Set<string>();
  return {
    keptPct: () => kept,
    /** Whether an open sidebar at `pct` is mid-drag: the group reports a
     *  change as it completes, a drag's only as the handle is let go. */
    midDrag: (pct: number) => last !== null && !samePct(pct, last.shown),
    /** Take a report in; true if it changed the kept share. */
    report(next: ShellReport): boolean {
      const restored = !seen.has(next.set);
      seen.add(next.set);
      const squeezed =
        last !== null &&
        next.shown < last.shown &&
        next.inspectorShown > last.inspectorShown &&
        !samePct(next.inspectorShown, last.inspectorShown);
      const moved =
        last?.set === next.set &&
        !samePct(next.asked, last.asked) &&
        !samePct(next.shown, last.shown) &&
        !squeezed;
      last = next;
      if (next.collapsed || next.dashAsked) return false;
      if (!moved && !(kept === null && restored)) return false;
      kept = next.asked;
      return true;
    },
  };
}

/**
 * How wide (px) the app sidebar opens for its kept share: what fits beside
 * the centre and an open task sidebar (`inspectorPx` null: none, or on its
 * rail) at their least, never under its own least. Asked for more, the panel
 * library makes the room by folding another panel.
 */
export function leftOpenPx({
  keptPct,
  nowPx,
  centrePx,
  inspectorPx,
  room: { groupPx, leftMinPx, inspectorMinPx },
}: {
  keptPct: number;
  /** The panels' widths as they are. */
  nowPx: number;
  centrePx: number;
  inspectorPx: number | null;
  room: ShellRoom;
}): number {
  const want = (Math.min(keptPct, LEFT_SIDEBAR_MAX_PCT) / 100) * groupPx;
  const fits =
    nowPx +
    Math.max(0, centrePx - MAIN_MIN_PX) +
    (inspectorPx === null ? 0 : Math.max(0, inspectorPx - inspectorMinPx));
  return Math.max(leftMinPx, Math.min(want, fits));
}
