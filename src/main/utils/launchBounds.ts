import { SHELL_MIN_PX } from '@shared/shellWidth';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window's width at launch, where the display has it: the least at
 *  which an editor opened beside Claude's terminal and the task sidebar, both
 *  at their defaults, shows its default 95 columns. */
const LAUNCH_WIDTH = 1520;

/** The window's least height; its least width follows the zoom (`minWindowSize`). */
const MIN_HEIGHT = 800;

/** Chromium's zoom: each level scales the page by this much. */
const ZOOM_BASE = 1.2;

/**
 * Where the window opens on a display: the whole height of its work area (the
 * screen but for the menu bar, the Dock or the taskbar), since every column in
 * Dash is a list that wants it, at `LAUNCH_WIDTH` or the area's width if
 * less, centred across.
 */
export function launchBounds(workArea: Rect): Rect {
  const width = Math.min(LAUNCH_WIDTH, workArea.width);
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y,
    width,
    height: workArea.height,
  };
}

/** The least size the window takes at `zoomLevel`: wide enough for the
 *  shell's floor (`SHELL_MIN_PX`, CSS px, which the zoom scales), or the work
 *  area where that is smaller, so the window never has to be taller or wider
 *  than its display. */
export function minWindowSize(
  workArea: Rect,
  zoomLevel: number,
): { width: number; height: number } {
  return {
    width: Math.min(Math.ceil(SHELL_MIN_PX * ZOOM_BASE ** zoomLevel), workArea.width),
    height: Math.min(MIN_HEIGHT, workArea.height),
  };
}
