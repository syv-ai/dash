import { BrowserWindow, app, screen } from 'electron';
import * as path from 'path';
import { minWindowSize } from '@main/utils/launchBounds';
import { nextZoomLevel, readZoomLevel, writeZoomLevel, type ZoomCommand } from './zoomLevel';

/*
 * The window's zoom, owned by Dash rather than Chromium: the app opens one
 * step in (Chromium's Cmd+"+", level 0.5, ≈ ×1.095), "Actual Size" returns
 * there rather than to level 0, and the user's level persists across
 * restarts in `<userData>/zoom.json`. Chromium's own per-host memory can't
 * tell "never zoomed" from "zoomed back to 0", so it isn't the store.
 */

const zoomFile = () => path.join(app.getPath('userData'), 'zoom.json');

let level: number | null = null;
const currentLevel = () => (level ??= readZoomLevel(zoomFile()));

/** Set a window's level, and its least size, which the level scales. */
function setLevel(window: BrowserWindow, zoomLevel: number): void {
  window.webContents.setZoomLevel(zoomLevel);
  const { workArea } = screen.getDisplayMatching(window.getBounds());
  const min = minWindowSize(workArea, zoomLevel);
  window.setMinimumSize(min.width, min.height);
}

/** Apply the level to a window now and after every load (a reload or a
 *  navigation would otherwise take Chromium's remembered level). */
export function applyZoom(window: BrowserWindow): void {
  const set = () => setLevel(window, currentLevel());
  set();
  window.webContents.on('did-finish-load', set);
}

/** Step every window's zoom and keep the level (the View menu's zoom items). */
export function zoom(command: ZoomCommand): void {
  level = nextZoomLevel(currentLevel(), command);
  writeZoomLevel(zoomFile(), level);
  for (const w of BrowserWindow.getAllWindows()) setLevel(w, level);
}
