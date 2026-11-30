import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { age, ago, dateTime, duration, fullDate, parseDbTime, span } from '../time';

const NOW = 1_700_000_000_000;
const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const D = 24 * H;

describe('age', () => {
  it('is the largest unit that fits, with no "ago"', () => {
    expect(age(NOW - 45_000, NOW)).toBe('45s');
    expect(age(NOW - 12 * MIN, NOW)).toBe('12m');
    expect(age(NOW - 3 * H, NOW)).toBe('3h');
    expect(age(NOW - 5 * D, NOW)).toBe('5d');
    expect(age(NOW - 8 * 30 * D, NOW)).toBe('8mo');
    expect(age(NOW - 2 * 365 * D, NOW)).toBe('2y');
  });

  it('clamps a future moment to 0s', () => {
    expect(age(NOW + 100_000, NOW)).toBe('0s');
  });

  it("is '' for an unknown moment", () => {
    expect(age(0, NOW)).toBe('');
    expect(age(NaN, NOW)).toBe('');
    expect(age('', NOW)).toBe('');
  });
});

describe('ago', () => {
  it('short: "just now" under a minute, then compact units', () => {
    expect(ago(NOW - 5_000, NOW)).toBe('just now');
    expect(ago(NOW - 3 * MIN, NOW)).toBe('3m ago');
    expect(ago(NOW - 90 * MIN, NOW)).toBe('1h ago');
    expect(ago(NOW - 25 * H, NOW)).toBe('1d ago');
    expect(ago(NOW - 4 * D, NOW)).toBe('4d ago');
  });

  it('long: units spelled out, "yesterday" for one day', () => {
    expect(ago(NOW - 20_000, NOW, 'long')).toBe('just now');
    expect(ago(NOW - MIN, NOW, 'long')).toBe('1 minute ago');
    expect(ago(NOW - 4 * MIN, NOW, 'long')).toBe('4 minutes ago');
    expect(ago(NOW - H, NOW, 'long')).toBe('1 hour ago');
    expect(ago(NOW - 3 * H, NOW, 'long')).toBe('3 hours ago');
    expect(ago(NOW - D, NOW, 'long')).toBe('yesterday');
    expect(ago(NOW - 2 * D, NOW, 'long')).toBe('2 days ago');
    expect(ago(NOW - 30 * D, NOW, 'long')).toBe('1 month ago');
    expect(ago(NOW - 5 * 30 * D, NOW, 'long')).toBe('5 months ago');
    expect(ago(NOW - 365 * D, NOW, 'long')).toBe('1 year ago');
    expect(ago(NOW - 2 * 365 * D, NOW, 'long')).toBe('2 years ago');
  });

  it('exact: "Now" under 5 s, else the duration', () => {
    expect(ago(NOW, NOW, 'exact')).toBe('Now');
    expect(ago(NOW - 40_000, NOW, 'exact')).toBe('40 s ago');
    expect(ago(NOW - 12 * MIN, NOW, 'exact')).toBe('12 min ago');
    expect(ago(NOW - H, NOW, 'exact')).toBe('1 h ago');
    expect(ago(NOW - 80 * MIN, NOW, 'exact')).toBe('1 h 20 min ago');
  });

  it('tolerates a clock that jumped backwards', () => {
    expect(ago(NOW + 5 * MIN, NOW)).toBe('just now');
    expect(ago(NOW + 5 * MIN, NOW, 'long')).toBe('just now');
    expect(ago(NOW + 5 * MIN, NOW, 'exact')).toBe('Now');
  });

  it('reads a Date and a date string as the same moment', () => {
    const at = NOW - 3 * H;
    expect(ago(new Date(at), NOW)).toBe('3h ago');
    expect(ago(new Date(at).toISOString(), NOW)).toBe('3h ago');
  });

  it("is '' for an unknown moment", () => {
    expect(ago(0, NOW)).toBe('');
    expect(ago('not a date', NOW, 'long')).toBe('');
    expect(ago(NaN, NOW, 'exact')).toBe('');
  });
});

describe('duration', () => {
  it('rounds to seconds, then minutes, then hours and minutes', () => {
    expect(duration(40_000)).toBe('40 s');
    expect(duration(12 * MIN)).toBe('12 min');
    expect(duration(H)).toBe('1 h');
    expect(duration(80 * MIN)).toBe('1 h 20 min');
  });
});

describe('span', () => {
  it('reads a span ahead to the minute', () => {
    expect(span(30 * MIN)).toBe('30m');
    expect(span(2 * H + 10 * MIN)).toBe('2h 10m');
    expect(span(2 * D + 3 * H)).toBe('2d 3h');
    expect(span(3 * D)).toBe('3d');
  });
});

describe('unit boundaries', () => {
  it.each([
    // how long ago, then age, ago, ago long, ago exact
    ['0 s', 0, '0s', 'just now', 'just now', 'Now'],
    ['59 s', 59 * S, '59s', 'just now', 'just now', '59 s ago'],
    ['60 s', 60 * S, '1m', '1m ago', '1 minute ago', '1 min ago'],
    ['59 m', 59 * MIN, '59m', '59m ago', '59 minutes ago', '59 min ago'],
    ['60 m', 60 * MIN, '1h', '1h ago', '1 hour ago', '1 h ago'],
    ['23 h', 23 * H, '23h', '23h ago', '23 hours ago', '23 h ago'],
    ['24 h', 24 * H, '1d', '1d ago', 'yesterday', '24 h ago'],
    ['7 d', 7 * D, '7d', '7d ago', '7 days ago', '168 h ago'],
    ['30 d', 30 * D, '1mo', '1mo ago', '1 month ago', '720 h ago'],
    ['360 d', 360 * D, '12mo', '12mo ago', '12 months ago', '8640 h ago'],
    ['365 d', 365 * D, '1y', '1y ago', '1 year ago', '8760 h ago'],
  ])('%s ago', (_, ms, compact, short, long, exact) => {
    expect(age(NOW - ms, NOW)).toBe(compact);
    expect(ago(NOW - ms, NOW)).toBe(short);
    expect(ago(NOW - ms, NOW, 'long')).toBe(long);
    expect(ago(NOW - ms, NOW, 'exact')).toBe(exact);
  });

  it.each([
    // the length, then duration, span
    ['0 s', 0, '0 s', '0m'],
    ['59 s', 59 * S, '59 s', '1m'],
    ['60 s', 60 * S, '1 min', '1m'],
    ['59 m', 59 * MIN, '59 min', '59m'],
    ['60 m', 60 * MIN, '1 h', '1h 0m'],
    ['23 h', 23 * H, '23 h', '23h 0m'],
    ['24 h', 24 * H, '24 h', '1d'],
    ['365 d', 365 * D, '8760 h', '365d'],
  ])('%s', (_, ms, long, ahead) => {
    expect(duration(ms)).toBe(long);
    expect(span(ms)).toBe(ahead);
  });
});

describe('dateTime and fullDate', () => {
  const at = Date.UTC(2026, 10, 26, 9, 0);
  const clock = { locale: 'en-GB', timeZone: 'UTC' };

  it('dateTime leads with the weekday', () => {
    expect(dateTime(at, clock)).toBe('Thu 26/11/2026, 09:00');
    expect(dateTime(new Date(at), clock)).toBe('Thu 26/11/2026, 09:00');
  });

  it('fullDate is the medium date and short time', () => {
    expect(fullDate(at, clock)).toBe('26 Nov 2026, 09:00');
    expect(fullDate(at, { locale: 'en-US', timeZone: 'UTC' })).toBe('Nov 26, 2026, 9:00 AM');
  });
});

describe("SQLite's CURRENT_TIMESTAMP", () => {
  // A zone off UTC, so reading the string as local time would show.
  const tz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    process.env.TZ = tz;
  });

  const UTC_10AM = Date.UTC(2026, 10, 20, 10, 0, 0);

  it('parses as UTC, not local time', () => {
    expect(parseDbTime('2026-11-20 10:00:00')?.getTime()).toBe(UTC_10AM);
    expect(parseDbTime('2026-11-20 10:00:00.250')?.getTime()).toBe(UTC_10AM + 250);
  });

  it('leaves ISO strings to their own zone', () => {
    expect(parseDbTime('2026-11-20T10:00:00.000Z')?.getTime()).toBe(UTC_10AM);
    expect(parseDbTime('2026-11-20T12:00:00+02:00')?.getTime()).toBe(UTC_10AM);
  });

  it('is null for empty or garbage values', () => {
    expect(parseDbTime(null)).toBeNull();
    expect(parseDbTime('')).toBeNull();
    expect(parseDbTime('soon')).toBeNull();
  });

  it('is read as UTC by every formatter that takes a string', () => {
    expect(ago('2026-11-20 10:00:00', UTC_10AM + 5 * MIN)).toBe('5m ago');
    expect(fullDate('2026-11-20 10:00:00', { locale: 'en-US', timeZone: 'UTC' })).toBe(
      fullDate(UTC_10AM, { locale: 'en-US', timeZone: 'UTC' }),
    );
    expect(dateTime('2026-11-20 10:00:00', { locale: 'en-US', timeZone: 'UTC' })).toBe(
      dateTime(UTC_10AM, { locale: 'en-US', timeZone: 'UTC' }),
    );
  });
});
