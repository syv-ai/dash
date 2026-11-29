/** What became of a working file's unsaved edits. One save of a file at a
 *  time (`queueSave`): `saving` is followed by its `saved` or `saveFailed`
 *  before the next `saving`. */
export interface BufferListener {
  /** A save begins: the buffer as it is now is what gets written. */
  saving(uri: string): void;
  /** They were written to disk, as they were when the save began: said of a
   *  file closed since, too. */
  saved(uri: string): void;
  /** The save that began wrote nothing: they are as unsaved as before. */
  saveFailed(uri: string): void;
  /** They are gone: undone, given up for the disk's text, or closed with. */
  discarded(uri: string): void;
}

const listeners = new Set<BufferListener>();

/**
 * Follow working files' unsaved edits to their end: what is kept beside a
 * buffer until then (its comments' lines, D98) is saved or dropped with it.
 * `models.ts` says when; apart from it so a follower doesn't load Monaco.
 */
export function onBuffer(listener: BufferListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For `models.ts`: what became of the buffer at `uri`. */
export function tellBuffer(what: keyof BufferListener, uri: string): void {
  for (const listener of listeners) listener[what](uri);
}
