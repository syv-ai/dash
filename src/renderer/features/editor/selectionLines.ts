import type { LineRange } from '@shared/lineRange';

/** The lines a selection covers: one ending at column 1 stops on the line above (a
 *  selection of whole lines ends at the next line's start). An empty one is its line. */
export function selectionLines(sel: {
  startLineNumber: number;
  endLineNumber: number;
  endColumn: number;
}): LineRange {
  const end =
    sel.endColumn === 1 && sel.endLineNumber > sel.startLineNumber
      ? sel.endLineNumber - 1
      : sel.endLineNumber;
  return { start: sel.startLineNumber, end };
}
