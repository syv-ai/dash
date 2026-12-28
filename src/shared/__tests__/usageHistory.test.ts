import { describe, expect, it } from 'vitest';
import { addDays, streaksIn } from '../usageHistory';

const on = (...dates: string[]) => dates.map((date) => ({ date, messages: 1, sessions: 1 }));

it('goes over a month, a leap day and the night the clocks change', () => {
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
});

describe('a streak', () => {
  const days = on('2026-12-01', '2026-12-02', '2026-12-03', '2026-12-25', '2026-12-26');

  it('goes on while today has nothing yet, and ends after a day without', () => {
    expect(streaksIn(days, '2026-12-26')).toEqual({ longest: 3, current: 2 });
    expect(streaksIn(days, '2026-12-27')).toEqual({ longest: 3, current: 2 });
    expect(streaksIn(days, '2026-12-28')).toEqual({ longest: 3, current: 0 });
  });

  it('is none without a day', () => {
    expect(streaksIn([], '2026-12-28')).toEqual({ longest: 0, current: 0 });
  });
});
