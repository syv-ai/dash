import { app, BrowserWindow, Notification } from 'electron';
import { caught } from '@shared/caught';

/**
 * Dash's window as main's services see it, resolved at each call: a window
 * reopened from the Dock (macOS) is a new one, so nothing holds on to it.
 */

/** The first open window, or null when Dash has none. */
export function mainWindow(): BrowserWindow | null {
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null;
}

/** Some Dash window has focus. */
export function isAppFocused(): boolean {
  return BrowserWindow.getFocusedWindow() !== null;
}

/** Some Dash window is on screen: shown and not minimised. */
export function isAppOnScreen(): boolean {
  return BrowserWindow.getAllWindows().some((w) => w.isVisible() && !w.isMinimized());
}

/**
 * Restore, show and focus Dash's window; null when it has none. `steal` takes
 * focus from the app in front on macOS, for a request from another app's agent.
 */
export function bringToFront(opts: { steal?: boolean } = {}): BrowserWindow | null {
  const win = mainWindow();
  if (!win) return null;
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === 'darwin') app.focus({ steal: opts.steal ?? false });
  win.focus();
  return win;
}

/** Shown notifications until clicked or closed: one only the OS holds can be
 *  collected, and its click then runs nothing. */
const pending = new Set<Notification>();

/**
 * Show a desktop notification; a click brings Dash to the front, then runs
 * `onClick`. Does nothing where the OS has none, and never throws.
 */
export function notifyDesktop(n: { title: string; body: string; onClick?: () => void }): void {
  try {
    if (!Notification.isSupported()) return;
    const notification = new Notification({ title: n.title, body: n.body });
    notification.on('click', () => {
      pending.delete(notification);
      bringToFront();
      n.onClick?.();
    });
    notification.on('close', () => pending.delete(notification));
    pending.add(notification);
    notification.show();
  } catch (err) {
    caught('appWindow.notify', err, 'no desktop notification');
  }
}
