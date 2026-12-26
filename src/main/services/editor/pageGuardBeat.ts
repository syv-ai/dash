/*
 * What `PageGuard` and its thread agree on: how often, where in the memory they
 * share, and what a stall is.
 */

/** How often main beats, and how often the guard's thread looks for the beat. */
export const BEAT_MS = 100;

/** Main's beats so far. */
export const BEATS = 0;
/** Not 0 once the thread has ended the pages, until main has seen it. */
export const ENDED = 1;

/**
 * Looks in a row without a beat, 1.5 s, that are a stall. Past main's own slow
 * moments, and early enough that what a page has queued up by then is still
 * dealt with inside a few seconds.
 */
const STALL_LOOKS = 15;

/**
 * Tells a stall of main from its beats, asked once per look with the beats so
 * far. It counts looks, never the time: while the Mac sleeps, or this thread is
 * held up itself, nobody looks, so nothing is missed. A look with a beat takes
 * back one without, so a page that lets a beat through now and then is a stall
 * too, only a little later. One that frees main as long as it holds it never is:
 * the person can close its tab in between.
 */
export function stallMeter(): (beats: number) => boolean {
  let last = 0;
  let missed = 0;
  return (beats) => {
    missed = beats === last ? missed + 1 : Math.max(0, missed - 1);
    last = beats;
    if (missed < STALL_LOOKS) return false;
    missed = 0;
    return true;
  };
}
