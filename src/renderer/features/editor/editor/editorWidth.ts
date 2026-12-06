/** The editor's text size (px), the diff options' `fontSize`. */
export const EDITOR_FONT_PX = 12;

/** The columns an editor shows when it first opens: an 80-column line and 15
 *  to spare, so a line a little over the limit still reads whole. */
export const EDITOR_DEFAULT_COLUMNS = 95;

/** What an editor draws beside its text (px), at its widest: three digits of
 *  line numbers (22) and the comment icons' room (30), the scrollbar (12) and
 *  its sheet's sides (10), measured in a running Dash. */
const EDITOR_CHROME_PX = 76;

/** Monaco's own default family per platform, which Dash doesn't override. */
const FONT_STACK = 'Menlo, Monaco, Consolas, "Droid Sans Mono", "Courier New", monospace';

/** A monospace advance where the font can't be measured (no canvas). */
const FALLBACK_CHAR_PX = EDITOR_FONT_PX * 0.6;

/** The width (px) an editor needs to show `columns` of text unwrapped,
 *  measured in the editor's font. */
export function editorWidthPx(columns: number): number {
  const context = document.createElement('canvas').getContext('2d');
  let charPx = FALLBACK_CHAR_PX;
  if (context) {
    context.font = `${EDITOR_FONT_PX}px ${FONT_STACK}`;
    charPx = context.measureText('0'.repeat(100)).width / 100 || FALLBACK_CHAR_PX;
  }
  return Math.ceil(columns * charPx) + EDITOR_CHROME_PX;
}
