import { LEFT_SIDEBAR_MAX_PCT, MAIN_MIN_PX, type ShellRoom } from './shellFit';

/** What the shell's group reports as a change of its layout completes. */
export interface ShellReport {
  /** The panels it lays out: the library keeps a layout per set of them. */
  set: string;
  /** The app sidebar's share (%) as last asked for, which a narrow window or
   *  another panel's least width clamps without changing. */
  asked: number;
  /** Whether the app sidebar rests on its rail. */
  collapsed: boolean;
}

/** The panel library's precision for a share. */
const SAME_PCT = 0.001;

/**
 * The app sidebar's one width: the share of the shell (%) last asked for
 * while it was open, over every set of panels. A set's first report is the
 * library's own stored layout for it, which nobody asked for just now; on its
 * rail the sidebar has no width to keep; and a report with the share asked
 * before is the library fitting it to the window. `kept` null: none kept yet,
 * and the first open layout seen is taken, whoever's it is.
 */
export function createLeftWidth(kept: number | null) {
  let last: ShellReport | null = null;
  return {
    keptPct: () => kept,
    /** Take a report in; true if it changed the kept share. */
    report(next: ShellReport): boolean {
      const asksAnew = last?.set === next.set && Math.abs(next.asked - last.asked) > SAME_PCT;
      last = next;
      if (next.collapsed || (kept !== null && !asksAnew)) return false;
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
