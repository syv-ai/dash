import type { IBuffer, IBufferRange } from '@xterm/xterm';

/** The buffer's text around a row, and the cells its characters sit in. */
export interface BufferRun {
  readonly text: string;
  /** The cells `text.slice(from, to)` covers, as xterm takes a link's range (1-based, both ends in). */
  range(from: number, to: number): IBufferRange;
  /** `text.slice(from, to)` touches an edge the window cut: it may be part of a longer token. */
  cut(from: number, to: number): boolean;
}

/**
 * The wrapped run around `row` (1-based) as one text, read no further from the
 * row than `maxChars` could reach (D184): a link provider asks on every hover,
 * and minified output wraps one line over thousands of rows. A run whose start
 * scrolled out of the scrollback is cut too.
 *
 * A string index isn't a cell (D182): a wide character takes two cells and one
 * character, an astral one two characters and one cell, a zero-width one rides
 * in the cell before it; so each character keeps the cell it came from, as
 * xterm's web links addon maps them.
 */
export function readAround(
  buffer: IBuffer,
  row: number,
  cols: number,
  maxChars: number,
): BufferRun {
  const y = row - 1;
  const reach = Math.ceil(maxChars / cols);
  let first = y;
  while (first > Math.max(0, y - reach) && buffer.getLine(first)?.isWrapped) first--;
  let last = y;
  while (last < y + reach && buffer.getLine(last + 1)?.isWrapped) last++;
  const cutBefore = buffer.getLine(first)?.isWrapped ?? false;
  const cutAfter = buffer.getLine(last + 1)?.isWrapped ?? false;

  const cells: { x: number; y: number; width: number }[] = [];
  let text = '';
  const cell = buffer.getNullCell();
  const next = buffer.getNullCell();
  const startsWide = (y: number) => buffer.getLine(y)?.getCell(0, next)?.getWidth() === 2;
  for (let i = first; i <= last; i++) {
    const line = buffer.getLine(i);
    if (!line) break;
    for (let x = 0; x < line.length; x++) {
      line.getCell(x, cell);
      const width = cell.getWidth();
      // The second half of a wide character: its first half holds the text.
      if (width === 0) continue;
      const chars = cell.getChars();
      // A wide character that didn't fit leaves a row's last cell empty and starts the next row.
      if (!chars && i < last && x === line.length - 1 && startsWide(i + 1)) continue;
      const shown = chars || ' ';
      for (let k = 0; k < shown.length; k++) cells.push({ x: x + 1, y: i + 1, width });
      text += shown;
    }
  }
  const run = text.trimEnd();
  return {
    text: run,
    range(from, to) {
      const start = cells[from]!;
      const end = cells[to - 1]!;
      return {
        start: { x: start.x, y: start.y },
        end: { x: end.x + end.width - 1, y: end.y },
      };
    },
    cut: (from, to) => (cutBefore && from === 0) || (cutAfter && to === run.length),
  };
}
