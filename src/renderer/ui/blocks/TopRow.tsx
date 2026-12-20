import * as React from 'react';
import { firstFitting, useFittedDensity } from '@renderer/ui/hooks';

/** What the row shows: its start and end, or (too narrow for both) its start
 *  alone. */
export type TopRowFit = 'both' | 'start';

/** Room the row must have beyond its least natural width (the start at its
 *  most compact, the gap, the end), so the two never run into each other. */
export const TOP_ROW_COMFORT_PX = 16;

/** Both while the least row (`needs[0]`) plus `TOP_ROW_COMFORT_PX` fits
 *  `available`, else the start alone: the end (Files' "All files") gives
 *  way whole, as a view that narrow isn't worth switching. */
export const fitTopRow = (available: number, needs: readonly number[]): TopRowFit =>
  firstFitting(available - TOP_ROW_COMFORT_PX, needs, ['both'] as const) ?? 'start';

/**
 * A task sidebar view's top row, over a hairline: what the view stands on at
 * the start (Files' sync text), a switch at the end (its "All files"), and
 * the view's `tools` (its `SearchToggle`) last. Where even `startLeast` and
 * the end don't fit side by side (`fitTopRow`), the end hides; the tools
 * never do.
 */
export function TopRow({
  start,
  startLeast = start,
  end,
  tools,
}: {
  start?: React.ReactNode;
  startLeast?: React.ReactNode;
  end?: React.ReactNode;
  tools?: React.ReactNode;
}) {
  const { rootRef, sizerRef, density } = useFittedDensity<TopRowFit>(
    fitTopRow,
    'both',
    Boolean(start && end),
  );
  if (!start && !end && !tools) return null;
  const showEnd = !start || density === 'both';
  return (
    <div className="type-caption relative flex h-11 shrink-0 items-center gap-2 px-3">
      {/* The start and the end, fitted; the tools stay outside the fit. */}
      <div
        ref={rootRef}
        className="relative flex min-w-0 flex-1 items-center justify-between gap-2"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">{start}</div>
        {showEnd && end}
        {/* The least row, measured. */}
        <div
          ref={sizerRef}
          aria-hidden
          className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
        >
          {start && end && (
            <div className="flex w-max items-center gap-2">
              <div className="flex items-center gap-2">{startLeast}</div>
              {end}
            </div>
          )}
        </div>
      </div>
      {tools}
      <div aria-hidden className="absolute inset-x-1/10 bottom-0 h-px bg-line" />
    </div>
  );
}
