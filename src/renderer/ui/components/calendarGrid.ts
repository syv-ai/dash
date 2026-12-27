/** The squares of an `ActivityCalendar`: where each day stands, and how strong it is. */

export interface CalendarDay {
  /** `YYYY-MM-DD`. */
  date: string;
  count: number;
}

export interface CalendarCell {
  date: string;
  week: number;
  /** 0 for Monday. */
  weekday: number;
}

const two = (n: number) => String(n).padStart(2, '0');
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short' });
/** A month's name takes this many weeks' width. */
const NAME_WEEKS = 3;

/** The days of the last `weeks` weeks up to `today`, and the week each month begins in, where its name has room. */
export function calendarOf(
  today: string,
  weeks: number,
): { cells: CalendarCell[]; months: { week: number; name: string }[] } {
  const [y = 0, m = 1, d = 1] = today.split('-').map(Number);
  const lastWeekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const cells: CalendarCell[] = [];
  const months: { week: number; name: string }[] = [];
  const count = Math.max(0, (weeks - 1) * 7 + lastWeekday + 1);
  for (let i = 0; i < count; i++) {
    // By the calendar, not by hours: a day may have 23 of them.
    const day = new Date(y, m - 1, d - (count - 1 - i));
    const week = Math.floor(i / 7);
    const date = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
    cells.push({ date, week, weekday: i % 7 });
    const hasRoom = week <= weeks - NAME_WEEKS && week >= (months.at(-1)?.week ?? -9) + NAME_WEEKS;
    if (day.getDate() === 1 && hasRoom) months.push({ week, name: MONTH.format(day) });
  }
  return { cells, months };
}

/** Each day's level, 1 to 4: which quarter of the days it is in, so that one huge day doesn't pale the rest. */
export function levelsOf(days: readonly CalendarDay[]): Map<string, number> {
  const counts = days.map(({ count }) => count).filter((count) => count > 0);
  counts.sort((a, b) => a - b);
  const quarters = [0.25, 0.5, 0.75].map((at) => counts[Math.floor(at * counts.length)] ?? 0);
  return new Map(
    days.flatMap(({ date, count }) =>
      count > 0 ? [[date, 1 + quarters.filter((least) => count >= least).length]] : [],
    ),
  );
}
