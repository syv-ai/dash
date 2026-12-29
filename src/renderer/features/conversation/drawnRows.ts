import { useCallback, useState } from 'react';
import type { ConversationRow } from '@shared/conversation/transcript';

/**
 * How many rows are drawn as a conversation opens, and how many more each time the person comes
 * near the first of them. Each one is a part of the page to lay out again with every new line.
 */
const STEP = 100;
/** Past this, what is far above the end is let go of again. */
const MOST = 3 * STEP;

export interface DrawnRows {
  /** The first row that is drawn, by its place among them all. */
  from: number;
  /** Draws the stretch before it. */
  drawEarlier: () => void;
  /** At the end: draws no more than its last rows, where there are many. */
  drawFewer: () => void;
}

/** Which of a conversation's rows are drawn: the last of them, and from there up as far as the person went. */
export function useDrawnRows(rows: readonly ConversationRow[]): DrawnRows {
  const { length } = rows;
  /** By its id: rows come before it too, as an earlier stretch is read. */
  const [first, setFirst] = useState<string>();
  const known = first === undefined ? -1 : rows.findIndex(({ id }) => id === first);
  // As it opens, or where a rewind took that row back.
  const from = known < 0 ? Math.max(0, length - STEP) : known;
  if (known < 0 && length > 0) setFirst(rows[from]!.id);

  const drawFrom = useCallback((at: number) => setFirst(rows[Math.max(0, at)]?.id), [rows]);
  return {
    from,
    drawEarlier: useCallback(() => drawFrom(from - STEP), [drawFrom, from]),
    drawFewer: useCallback(() => {
      if (length - from > MOST) drawFrom(length - STEP);
    }, [drawFrom, length, from]),
  };
}
