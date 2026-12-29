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

/** Left free above and below the window at launch, so its edges can be
 *  dragged, and for GNOME's top bar, which Electron's work area on Wayland
 *  leaves in. */
const LAUNCH_GAP = 24;

/** The window's least height; its least width follows the zoom (`minWindowSize`). */
const MIN_HEIGHT = 300;

/**
 * Where the window opens on a display: the height of its work area (the
 * screen but for the menu bar, the Dock or the taskbar) less `LAUNCH_GAP` at
 * each end, since every column in Dash is a list that wants it, at
 * `LAUNCH_WIDTH` or the area's width if less, centred across.
 */
export function launchBounds(workArea: Rect): Rect {
  const width = Math.min(LAUNCH_WIDTH, workArea.width);
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + LAUNCH_GAP,
    width,
    height: workArea.height - 2 * LAUNCH_GAP,
  };
}

/** The least size the window takes: wide enough for the shell's floor
 *  (`SHELL_MIN_PX`, CSS px, which `zoomFactor` scales) plus a framed window's
 *  frame (`frameWidth`), or the work area where that is smaller, so the window
 *  never has to be taller or wider than its display. */
export function minWindowSize(
  workArea: Rect,
  { zoomFactor, frameWidth }: { zoomFactor: number; frameWidth: number },
): { width: number; height: number } {
  return {
    width: Math.min(Math.ceil(SHELL_MIN_PX * zoomFactor) + frameWidth, workArea.width),
    height: Math.min(MIN_HEIGHT, workArea.height),
  };
}
