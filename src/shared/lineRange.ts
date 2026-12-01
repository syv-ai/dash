/** Lines of a file, 1-based and inclusive. */
export interface LineRange {
  start: number;
  end: number;
}

/**
 * The lines as a reference names them after `path:`, `12` or `12-18`, low to
 * high whichever way they were selected; `parseLines` reads it back.
 */
export function lineSpan(lines: LineRange): string {
  const lo = Math.min(lines.start, lines.end);
  const hi = Math.max(lines.start, lines.end);
  return lo === hi ? `${lo}` : `${lo}-${hi}`;
}
