import { BrowserWindow, type WebContents } from 'electron';
import type { EventArgs, MainEvent } from '@shared/ipc';
import { caught } from '@shared/caught';

/**
 * Main's only two ways to send the renderer an event, typed by `MainEvents`
 * (`@shared/ipc`): a channel that is not in the map, or a payload that does
 * not fit it, fails to compile. ESLint bans a literal-channel `.send(` anywhere
 * else in main.
 */

/**
 * Send an event to one window (or its web contents). Skips a destroyed target
 * and never throws: a send that fails (a payload that can't be cloned) is `caught`.
 * Returns whether the event was sent.
 */
export function sendTo<K extends MainEvent>(
  target: BrowserWindow | WebContents,
  channel: K,
  ...args: EventArgs<K>
): boolean {
  if (target.isDestroyed()) return false;
  const contents = 'webContents' in target ? target.webContents : target;
  try {
    contents.send(channel, ...args);
    return true;
  } catch (err) {
    caught('broadcast.send', err, `${channel} was not sent`);
    return false;
  }
}

/** Send an event to every open window; the rest still get it when one send fails. */
export function broadcast<K extends MainEvent>(channel: K, ...args: EventArgs<K>): void {
  for (const win of BrowserWindow.getAllWindows()) sendTo(win, channel, ...args);
}
