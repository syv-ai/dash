import { SHELL_MIN_PX } from '@shared/shellWidth';
import { RAIL_PX } from '@renderer/ui/components';

/** The centre (the agent's terminal) at its narrowest, in px: what the
 *  window's least width leaves beside both rails. Its header's name and
 *  actions still fit, and the TUI reflows to it. */
export const MAIN_MIN_PX = SHELL_MIN_PX - 2 * RAIL_PX;

/** The app sidebar's widest share of the shell (%). */
export const LEFT_SIDEBAR_MAX_PCT = 28;

/** Whether two shares (%) are one, at the panel library's precision. */
export const samePct = (a: number, b: number) => Math.abs(a - b) <= 0.001;

/** Each sidebar: open, or on its rail (`inspector` null: no task, no task sidebar). */
export interface ShellSides {
  left: boolean;
  inspector: boolean | null;
}

/** The sidebars as they are, and those the window's width put on their rails,
 *  to give back once it has room again. */
export interface ShellFit {
  open: ShellSides;
  taken: { left: boolean; inspector: boolean };
}

export interface ShellRoom {
  /** The shell's width, px. */
  groupPx: number;
  /** Each sidebar's least open width, px. */
  leftMinPx: number;
  inspectorMinPx: number;
}

const leftMaxPx = (room: ShellRoom) => (LEFT_SIDEBAR_MAX_PCT / 100) * room.groupPx;

/**
 * The sidebars that fit the shell's width, every panel at or over its least.
 * Narrowing, the app sidebar goes to its rail first, as expanding the editor
 * takes it first, then the task sidebar; widening, what narrowing took comes
 * back, last taken first, once it fits.
 */
export function fitShell({ open, taken }: ShellFit, room: ShellRoom): ShellFit {
  const need = (left: boolean, inspector: boolean | null) =>
    (left ? room.leftMinPx : RAIL_PX) +
    MAIN_MIN_PX +
    (inspector === null ? 0 : inspector ? room.inspectorMinPx : RAIL_PX);
  // Open, the app sidebar also needs its least within its widest share.
  const fits = (left: boolean, inspector: boolean | null) =>
    need(left, inspector) <= room.groupPx && (!left || room.leftMinPx <= leftMaxPx(room));
  let { left, inspector } = open;
  const next = { ...taken };
  if (next.inspector && inspector === false && fits(left, true)) {
    inspector = true;
    next.inspector = false;
  }
  if (next.left && !left && fits(true, inspector)) {
    left = true;
    next.left = false;
  }
  if (left && !fits(left, inspector)) {
    left = false;
    next.left = true;
  }
  if (inspector && !fits(left, inspector)) {
    inspector = false;
    next.inspector = true;
  }
  return { open: { left, inspector }, taken: next };
}

/** Each panel's width, px (`inspector` null: no task sidebar). */
export interface ShellWidths {
  left: number;
  main: number;
  inspector: number | null;
}

/**
 * The panels' widths for `open`: a closed sidebar on its rail, an open one at
 * the width it wants (`wantPx`) within its bounds, the task sidebar then the app
 * sidebar giving way toward their least where the centre needs the room, and
 * the centre the rest.
 */
export function shellWidths(
  open: ShellSides,
  room: ShellRoom,
  wantPx: { left: number; inspector: number },
): ShellWidths {
  let left = open.left ? Math.max(room.leftMinPx, Math.min(wantPx.left, leftMaxPx(room))) : RAIL_PX;
  let inspector =
    open.inspector === null
      ? null
      : open.inspector
        ? Math.max(room.inspectorMinPx, wantPx.inspector)
        : RAIL_PX;
  let over = left + MAIN_MIN_PX + (inspector ?? 0) - room.groupPx;
  if (over > 0 && open.inspector && inspector !== null) {
    const give = Math.min(over, inspector - room.inspectorMinPx);
    inspector -= give;
    over -= give;
  }
  if (over > 0 && open.left) left -= Math.min(over, left - room.leftMinPx);
  return { left, main: room.groupPx - left - (inspector ?? 0), inspector };
}
