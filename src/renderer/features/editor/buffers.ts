/** What became of a working file's unsaved edits. */
export interface BufferListener {
  /** They were written to disk. */
  saved(uri: string): void;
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

/** For `models.ts`: the buffer at `uri` was saved, or its edits discarded. */
export function tellBuffer(what: keyof BufferListener, uri: string): void {
  for (const listener of listeners) listener[what](uri);
}
