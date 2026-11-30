import type { IBuffer, IBufferCell, IBufferRange } from '@xterm/xterm';

/** A cell's OSC 8 link id, 0 for none. xterm's public cell type doesn't
 *  carry it; the cell `getCell` returns does (`extended.urlId`), and a fresh
 *  cell per call has it only where the buffer set it. */
const linkId = (cell: IBufferCell | undefined): number =>
  (cell as { extended?: { urlId?: number } } | undefined)?.extended?.urlId ?? 0;

/**
 * The whole text of the link a range is on. xterm reports a link one buffer
 * line at a time (its range is 1-based, both ends in), so a link wrapped
 * onto the next lines is rebuilt: across the wrapped run of lines it is on,
 * the unbroken run of cells that carry its link id. Without an id to go on,
 * just the range's own cells.
 */
export function linkText(buffer: IBuffer, range: IBufferRange): string {
  const y = range.start.y - 1;
  const line = buffer.getLine(y);
  if (!line) return '';
  const id = linkId(line.getCell(range.start.x - 1));
  if (!id) return line.translateToString(true, range.start.x - 1, range.end.x);

  let first = y;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  let last = y;
  while (buffer.getLine(last + 1)?.isWrapped) last++;

  const cells: IBufferCell[] = [];
  let at = -1;
  for (let i = first; i <= last; i++) {
    const l = buffer.getLine(i)!;
    for (let x = 0; x < l.length; x++) {
      if (i === y && x === range.start.x - 1) at = cells.length;
      cells.push(l.getCell(x)!);
    }
  }
  // The second half of a wide character carries no text of its own.
  const inLink = (c: IBufferCell) => linkId(c) === id || c.getWidth() === 0;
  let from = at;
  while (from > 0 && inLink(cells[from - 1]!)) from--;
  let to = at;
  while (to < cells.length - 1 && inLink(cells[to + 1]!)) to++;
  return cells
    .slice(from, to + 1)
    .map((c) => c.getChars())
    .join('');
}
