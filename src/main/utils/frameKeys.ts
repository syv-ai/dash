import type { WebContents } from 'electron';
import { matchesChord, type Chord, type FrameKey } from '@shared/keyChord';
import { sendTo } from '@main/utils/broadcast';

/*
 * A key pressed in a frame (a live page, a preview) goes to the frame's document
 * alone, often in another process, so Dash's window never hears of it. Main sees
 * every press before any page does, and hands the window those that are Dash's.
 *
 * The page has no part in it: `before-input-event` comes of a real press, never
 * of an event a script makes, and the page neither asks for a key nor learns
 * that one was taken.
 */

/** The chords each window wants from the frame the keyboard is in. */
const wanted = new WeakMap<WebContents, readonly Chord[]>();

export const setFrameChords = (page: WebContents, chords: readonly Chord[]): void =>
  void wanted.set(page, chords);

export function followFrameKeys(page: WebContents): void {
  page.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !page.focusedFrame?.parent) return;
    const key: FrameKey = {
      key: input.key,
      code: input.code,
      metaKey: input.meta,
      ctrlKey: input.control,
      altKey: input.alt,
      shiftKey: input.shift,
      repeat: input.isAutoRepeat,
    };
    const isDashs = wanted.get(page)?.some((chord) => matchesChord(key, chord, process.platform));
    if (!isDashs) return;
    // Chromium then tells nobody of the keys let go after it, for as long as the keyboard is in
    // the frame: the window takes it out (`frameKeys` in the renderer).
    event.preventDefault();
    sendTo(page, 'app:frameKey', key);
  });
}
