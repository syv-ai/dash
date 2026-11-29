/**
 * How far a line's text starts past its left edge, from its leading whitespace (monospace
 * font). Not asked of Monaco: `getOffsetForColumn` renders the editor first, firing its
 * size events into other components while `CommentOverlay` renders. All whitespace: 0.
 */
export function leadingIndentPx(line: string, tabSize: number, spaceWidth: number): number {
  let columns = 0;
  for (const ch of line) {
    if (ch === ' ') columns += 1;
    else if (ch === '\t') columns += tabSize - (columns % tabSize);
    else return columns * spaceWidth;
  }
  return 0;
}
