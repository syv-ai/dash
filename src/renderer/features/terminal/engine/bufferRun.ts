import type { IBuffer, IBufferRange } from '@xterm/xterm';

/** Lines of the buffer read as one text, and the cells its characters sit in. */
export interface BufferRun {
  readonly text: string;
  /** The cells `text.slice(from, to)` covers, as xterm takes a link's range (1-based, both ends in). */
  range(from: number, to: number): IBufferRange;
}

/**
 * Buffer lines `first`…`last` (0-based, a wrapped run or part of one) as one
 * text. A string index isn't a cell (D182): a wide character takes two cells
 * and one character, an astral one two characters and one cell, a zero-width
 * one rides in the cell before it; so each character keeps the cell it came
 * from, as xterm's web links addon maps them.
 */
export function readRun(buffer: IBuffer, first: number, last: number): BufferRun {
  const cells: { x: number; y: number; width: number }[] = [];
  let text = '';
  const cell = buffer.getNullCell();
  for (let y = first; y <= last; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    for (let x = 0; x < line.length; x++) {
      line.getCell(x, cell);
      const width = cell.getWidth();
      // The second half of a wide character: its first half holds the text.
      if (width === 0) continue;
      const chars = cell.getChars();
      // A wide character that didn't fit leaves a row's last cell empty and wraps.
      if (!chars && y < last && x === line.length - 1) continue;
      const shown = chars || ' ';
      for (let i = 0; i < shown.length; i++) cells.push({ x: x + 1, y: y + 1, width });
      text += shown;
    }
  }
  return {
    text: text.trimEnd(),
    range(from, to) {
      const start = cells[from]!;
      const end = cells[to - 1]!;
      return {
        start: { x: start.x, y: start.y },
        end: { x: end.x + end.width - 1, y: end.y },
      };
    },
  };
}
