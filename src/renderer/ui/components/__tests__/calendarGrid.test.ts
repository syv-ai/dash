import { expect, it } from 'vitest';
import { calendarOf, levelsOf } from '../calendarGrid';

it('ends on today, a week per column from Monday, each month named where it begins', () => {
  // A Sunday.
  const { cells, months } = calendarOf('2026-12-27', 10);
  expect(cells).toHaveLength(70);
  expect(cells[0]).toEqual({ date: '2026-10-19', week: 0, weekday: 0 });
  expect(cells.at(-1)).toEqual({ date: '2026-12-27', week: 9, weekday: 6 });
  expect(months).toEqual([
    { week: 1, name: 'Nov' },
    { week: 6, name: 'Dec' },
  ]);
  expect(calendarOf('2026-12-28', 10).cells).toHaveLength(64);
});

it('has a level per quarter of the days, however large the largest is', () => {
  const days = [1, 2, 3, 9000, 0].map((count, i) => ({ date: `d${i}`, count }));
  expect([...levelsOf(days)]).toEqual([
    ['d0', 1],
    ['d1', 2],
    ['d2', 3],
    ['d3', 4],
  ]);
});
