import type { WebContents } from 'electron';
import { caught } from '@shared/caught';

/**
 * Main-side watches held for a page, keyed by its web contents. A renderer's own
 * ref-count dies with a reload or a re-created window while main would keep
 * watching, so a sender's watches end with its page (`onPageEnd`).
 *
 * Per sender a key is held once (the renderer ref-counts its holders,
 * `createWatch`); across senders `start` runs for the first and its stop when
 * the last leaves. Keys are global, so callers prefix them (`ports:<taskId>`).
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

/** How many watches pages hold (the dev memory log). */
export function heldWatchCount(): number {
  return held.size;
}

function log(what: string, key: string): void {
  if (debug) console.log(`[senderWatches] ${what} ${key} (${held.size} live)`);
}

/**
 * Run `fn` whenever `sender`'s page ends: the commit of the next page in the same
 * contents (a reload; `did-navigate` is main-frame only), its renderer gone (the
 * reload after keeps the id) and the contents destroyed. The first page's commit
 * runs it too, and a crash and the reload after it each do, so it must bear a
 * call with nothing to end.
 */
export function onPageEnd(sender: Sender, fn: () => void): void {
  sender.on('did-navigate', () => fn());
  sender.on('render-process-gone', () => fn());
  sender.on('destroyed', () => fn());
}

function listen(sender: Sender): Set<string> {
  const known = bySender.get(sender.id);
  if (known) return known;
  const keys = new Set<string>();
  bySender.set(sender.id, keys);
  onPageEnd(sender, () => {
    for (const key of [...keys]) release(sender, key);
  });
  // After onPageEnd's own, so the keys are released first.
  sender.on('destroyed', () => bySender.delete(sender.id));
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
    caught('senderWatches.stop', error, `stopping ${key}`);
  }
  log('stop', key);
}

/** Whether any sender holds `key`. */
export function isWatched(key: string): boolean {
  return held.has(key);
}

/** @internal The live keys and how many senders hold each: for the tests' leak checks. */
export function watchedKeys(): Array<{ key: string; senders: number }> {
  return [...held].map(([key, watch]) => ({ key, senders: watch.senders.size }));
}
