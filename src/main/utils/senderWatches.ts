import type { WebContents } from 'electron';

/**
 * Main-side watches held on behalf of a page, keyed by its web contents.
 *
 * A renderer's own ref-count is lost when its page reloads (a store edit, a
 * crash) or its window is re-created (macOS `activate`), while main would keep
 * watching for a page that is gone. So each watch here belongs to a sender,
 * and a sender's watches end with its page: on `did-navigate` (a reload or a
 * new document), `render-process-gone` (a crash: the reload after keeps the
 * same id) and `destroyed`.
 *
 * - Per sender, a key is held once: a second `watchFor` starts nothing, and
 *   one `release` ends it. The renderer ref-counts its own holders
 *   (`createWatch`).
 * - Across senders, a key's `start` runs for the first and its stop when the
 *   last one leaves.
 *
 * Keys are global, so a caller prefixes its own (`ports:<taskId>`).
 */

/** What the helper needs of a `WebContents`. */
type Sender = Pick<WebContents, 'id' | 'on'>;

interface Held {
  stop: () => void;
  senders: Set<number>;
}

const held = new Map<string, Held>();
/** Each sender's keys; a sender is listened to from its first watch for good. */
const bySender = new Map<number, Set<string>>();

const debug = Boolean(process.env.DASH_DEBUG_WATCHES);

function log(what: string, key: string): void {
  if (debug) console.log(`[senderWatches] ${what} ${key} (${held.size} live)`);
}

function listen(sender: Sender): Set<string> {
  const known = bySender.get(sender.id);
  if (known) return known;
  const keys = new Set<string>();
  bySender.set(sender.id, keys);
  const releaseAll = () => {
    for (const key of [...keys]) release(sender, key);
  };
  sender.on('did-navigate', releaseAll);
  sender.on('render-process-gone', releaseAll);
  sender.on('destroyed', () => {
    releaseAll();
    bySender.delete(sender.id);
  });
  return keys;
}

/** Hold `key` for `sender`; `start` runs if nobody held it, and returns its stop. */
export function watchFor(sender: Sender, key: string, start: () => () => void): void {
  const keys = listen(sender);
  const watch = held.get(key);
  if (watch) {
    watch.senders.add(sender.id);
    keys.add(key);
    return;
  }
  // A throw leaves nothing held: the next watch tries again.
  const stop = start();
  held.set(key, { stop, senders: new Set([sender.id]) });
  keys.add(key);
  log('start', key);
}

/** Let go of `sender`'s hold on `key`; the watch stops once nobody holds it. */
export function release(sender: Pick<WebContents, 'id'>, key: string): void {
  bySender.get(sender.id)?.delete(key);
  const watch = held.get(key);
  if (!watch?.senders.delete(sender.id) || watch.senders.size > 0) return;
  held.delete(key);
  try {
    watch.stop();
  } catch (error) {
    console.error(`[senderWatches] stopping ${key} threw`, error);
  }
  log('stop', key);
}

/** Whether any sender holds `key`. */
export function isWatched(key: string): boolean {
  return held.has(key);
}

/** The live keys and how many senders hold each: for tests and the smoke check. */
export function watchedKeys(): Array<{ key: string; senders: number }> {
  return [...held].map(([key, watch]) => ({ key, senders: watch.senders.size }));
}
