import * as React from 'react';
import { useMeasure } from '@renderer/ui/hooks';
import { calendarOf, levelsOf, type CalendarDay } from './calendarGrid';

export type { CalendarDay } from './calendarGrid';

/** A day's square and its distance to the next, in px. */
const CELL = 9;
const PITCH = 11;
/** Room for the weekdays' names at the left and the months' on top. */
const LEFT = 30;
const TOP = 18;
const YEAR = 53;
/** How strong the ink of each level is: nothing, then four steps. */
const STRENGTH = [0.07, 0.25, 0.45, 0.7, 1];
const WEEKDAYS = [
  [0, 'Mon'],
  [2, 'Wed'],
  [4, 'Fri'],
] as const;

/**
 * A square per day, a column per week, as far back as there is room for (a year
 * at most): the more in a day, the stronger its ink. The caller shows what
 * `onHover` gives, as the squares are too small to be read by.
 */
export function ActivityCalendar({
  days,
  today,
  onHover,
  'aria-label': ariaLabel,
}: {
  /** The days with something in them; every other day had nothing. */
  days: readonly CalendarDay[];
  /** `YYYY-MM-DD`, the last day drawn. */
  today: string;
  /** The date under the pointer, or null as it leaves. */
  onHover: (date: string | null) => void;
  'aria-label': string;
}) {
  const [ref, size] = useMeasure<HTMLDivElement>();
  const weeks = Math.min(YEAR, Math.floor(((size?.width ?? 0) - LEFT) / PITCH));
  const { cells, months } = React.useMemo(() => calendarOf(today, weeks), [today, weeks]);
  const levels = React.useMemo(() => levelsOf(days), [days]);
  const height = TOP + 7 * PITCH;
  // The nearest square, so the gaps between them answer too.
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const week = Math.floor((e.clientX - box.left - LEFT) / PITCH);
    const weekday = Math.floor((e.clientY - box.top - TOP) / PITCH);
    onHover(cells.find((cell) => cell.week === week && cell.weekday === weekday)?.date ?? null);
  };
  return (
    <div ref={ref}>
      {weeks > 0 && (
        <svg
          role="img"
          aria-label={ariaLabel}
          width={LEFT + weeks * PITCH}
          height={height}
          className="block"
          onPointerMove={onPointerMove}
          onPointerLeave={() => onHover(null)}
        >
          {months.map(({ week, name }) => (
            <text key={week} x={LEFT + week * PITCH} y={10} className="fill-ink-3 text-xs">
              {name}
            </text>
          ))}
          {WEEKDAYS.map(([weekday, name]) => (
            <text key={name} x={0} y={TOP + weekday * PITCH + CELL} className="fill-ink-3 text-xs">
              {name}
            </text>
          ))}
          {cells.map(({ date, week, weekday }) => (
            <rect
              key={date}
              x={LEFT + week * PITCH}
              y={TOP + weekday * PITCH}
              width={CELL}
              height={CELL}
              rx={2}
              className="fill-ink"
              fillOpacity={STRENGTH[levels.get(date) ?? 0]}
            />
          ))}
        </svg>
      )}
    </div>
  );
}
