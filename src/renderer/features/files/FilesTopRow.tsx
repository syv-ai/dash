import * as React from 'react';
import { firstFitting, useFittedDensity } from '@renderer/ui/hooks';

/** What the row shows: its start and end, or (too narrow for both) its start
 *  alone. */
export type FilesTopRowFit = 'both' | 'start';

/** Room the row must have beyond its least natural width (the start at its
 *  most compact, the gap, the end), so the two never run into each other. */
export const FILES_TOP_ROW_COMFORT_PX = 16;

/** Both while the least row (`needs[0]`) plus `FILES_TOP_ROW_COMFORT_PX` fits
 *  `available`, else the start alone: the end (Files' "All files") gives
 *  way whole, as a tree that narrow isn't worth showing. */
export const fitFilesTopRow = (available: number, needs: readonly number[]): FilesTopRowFit =>
  firstFitting(available - FILES_TOP_ROW_COMFORT_PX, needs, ['both'] as const) ?? 'start';

/**
 * A Files pane's top row: the sync text or tally at the start, the "All files"
 * switch at the end. Where even `startLeast` and the end don't fit side by side
 * (`fitFilesTopRow`), the end hides.
 */
export function FilesTopRow({
  start,
  startLeast = start,
  end,
}: {
  start?: React.ReactNode;
  startLeast?: React.ReactNode;
  end?: React.ReactNode;
}) {
  const { rootRef, sizerRef, density } = useFittedDensity<FilesTopRowFit>(
    fitFilesTopRow,
    'both',
    Boolean(start && end),
  );
  if (!start && !end) return null;
  const showEnd = !start || density === 'both';
  return (
    <div
      ref={rootRef}
      className="type-caption relative flex h-11 shrink-0 items-center justify-between gap-2 px-3"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">{start}</div>
      {showEnd && end}
      <div aria-hidden className="absolute inset-x-1/10 bottom-0 h-px bg-line" />
      {/* The least row, measured. */}
      <div
        ref={sizerRef}
        aria-hidden
        className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        {start && end && (
          <div className="flex w-max items-center gap-2 px-3">
            <div className="flex items-center gap-2">{startLeast}</div>
            {end}
          </div>
        )}
      </div>
    </div>
  );
}
