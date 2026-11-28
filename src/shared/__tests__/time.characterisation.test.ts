import { describe, expect, it } from 'vitest';
import { age, ago, dateTime, duration, fullDate, span } from '../time';

// Regression tables: each former formatter's site, at the same offsets, now
// called through shared/time.ts. Written first against the nine old
// formatters; a row that differs from then is a listed copy change (step
// 2.1 of the refactor plan).

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const D = 24 * H;

/** How long before now, in ms; `future` is a minute ahead, `invalid` NaN. */
const OFFSETS: [label: string, ms: number][] = [
  ['0 s', 0],
  ['59 s', 59 * S],
  ['60 s', 60 * S],
  ['59 m', 59 * MIN],
  ['60 m', 60 * MIN],
  ['23 h', 23 * H],
  ['24 h', 24 * H],
  ['2 d', 2 * D],
  ['6 d', 6 * D],
  ['7 d', 7 * D],
  ['30 d', 30 * D],
  ['360 d', 360 * D],
  ['365 d', 365 * D],
  ['future', -MIN],
  ['invalid', NaN],
];

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

/** Each offset's output; a formatter that throws shows as `throws`. */
function table(f: (offsetMs: number) => string): Record<string, string> {
  const run = (ms: number) => {
    try {
      return f(ms);
    } catch {
      return 'throws';
    }
  };
  return Object.fromEntries(OFFSETS.map(([label, ms]) => [label, run(ms)]));
}

describe('compact ages: blame, commit hover, history, agent files, foreign sessions', () => {
  it('age', () => {
    expect(table((ms) => age(NOW - ms, NOW))).toMatchInlineSnapshot(`
      {
        "0 s": "0s",
        "2 d": "2d",
        "23 h": "23h",
        "24 h": "1d",
        "30 d": "1mo",
        "360 d": "12mo",
        "365 d": "1y",
        "59 m": "59m",
        "59 s": "59s",
        "6 d": "6d",
        "60 m": "1h",
        "60 s": "1m",
        "7 d": "7d",
        "future": "0s",
        "invalid": "",
      }
    `);
  });
});

describe("short ago: commit graph row, project page's tasks", () => {
  it('ago short', () => {
    expect(table((ms) => ago(NOW - ms, NOW))).toMatchInlineSnapshot(`
      {
        "0 s": "just now",
        "2 d": "2d ago",
        "23 h": "23h ago",
        "24 h": "1d ago",
        "30 d": "1mo ago",
        "360 d": "12mo ago",
        "365 d": "1y ago",
        "59 m": "59m ago",
        "59 s": "just now",
        "6 d": "6d ago",
        "60 m": "1h ago",
        "60 s": "1m ago",
        "7 d": "7d ago",
        "future": "just now",
        "invalid": "",
      }
    `);
  });

  it('ago short from an ISO string', () => {
    expect(
      table((ms) => ago(Number.isNaN(ms) ? 'not a date' : new Date(NOW - ms).toISOString(), NOW)),
    ).toMatchInlineSnapshot(`
      {
        "0 s": "just now",
        "2 d": "2d ago",
        "23 h": "23h ago",
        "24 h": "1d ago",
        "30 d": "1mo ago",
        "360 d": "12mo ago",
        "365 d": "1y ago",
        "59 m": "59m ago",
        "59 s": "just now",
        "6 d": "6d ago",
        "60 m": "1h ago",
        "60 s": "1m ago",
        "7 d": "7d ago",
        "future": "just now",
        "invalid": "",
      }
    `);
  });
});

describe("long ago: last active, own review, PR comment, PR card standing, the updater's last check", () => {
  it('ago long', () => {
    expect(table((ms) => ago(NOW - ms, NOW, 'long'))).toMatchInlineSnapshot(`
      {
        "0 s": "just now",
        "2 d": "2 days ago",
        "23 h": "23 hours ago",
        "24 h": "yesterday",
        "30 d": "1 month ago",
        "360 d": "12 months ago",
        "365 d": "1 year ago",
        "59 m": "59 minutes ago",
        "59 s": "just now",
        "6 d": "6 days ago",
        "60 m": "1 hour ago",
        "60 s": "1 minute ago",
        "7 d": "7 days ago",
        "future": "just now",
        "invalid": "",
      }
    `);
  });
});

describe('the health timeline', () => {
  it('ago exact', () => {
    expect(table((ms) => ago(NOW - ms, NOW, 'exact'))).toMatchInlineSnapshot(`
      {
        "0 s": "Now",
        "2 d": "48 h ago",
        "23 h": "23 h ago",
        "24 h": "24 h ago",
        "30 d": "720 h ago",
        "360 d": "8640 h ago",
        "365 d": "8760 h ago",
        "59 m": "59 min ago",
        "59 s": "59 s ago",
        "6 d": "144 h ago",
        "60 m": "1 h ago",
        "60 s": "1 min ago",
        "7 d": "168 h ago",
        "future": "Now",
        "invalid": "",
      }
    `);
  });

  it('duration', () => {
    expect(table((ms) => duration(ms))).toMatchInlineSnapshot(`
      {
        "0 s": "0 s",
        "2 d": "48 h",
        "23 h": "23 h",
        "24 h": "24 h",
        "30 d": "720 h",
        "360 d": "8640 h",
        "365 d": "8760 h",
        "59 m": "59 min",
        "59 s": "59 s",
        "6 d": "144 h",
        "60 m": "1 h",
        "60 s": "1 min",
        "7 d": "168 h",
        "future": "-60 s",
        "invalid": "NaN h",
      }
    `);
  });
});

describe('spans ahead and full dates', () => {
  it('span', () => {
    expect(table((ms) => span(ms))).toMatchInlineSnapshot(`
      {
        "0 s": "0m",
        "2 d": "2d",
        "23 h": "23h 0m",
        "24 h": "1d",
        "30 d": "30d",
        "360 d": "360d",
        "365 d": "365d",
        "59 m": "59m",
        "59 s": "1m",
        "6 d": "6d",
        "60 m": "1h 0m",
        "60 s": "1m",
        "7 d": "7d",
        "future": "-1m",
        "invalid": "NaNd",
      }
    `);
  });

  it('dateTime (en-GB, UTC)', () => {
    expect(table((ms) => dateTime(NOW - ms, { locale: 'en-GB', timeZone: 'UTC' })))
      .toMatchInlineSnapshot(`
      {
        "0 s": "Sat 28/11/2026, 12:00",
        "2 d": "Thu 26/11/2026, 12:00",
        "23 h": "Fri 27/11/2026, 13:00",
        "24 h": "Fri 27/11/2026, 12:00",
        "30 d": "Thu 29/10/2026, 12:00",
        "360 d": "Wed 03/12/2025, 12:00",
        "365 d": "Fri 28/11/2025, 12:00",
        "59 m": "Sat 28/11/2026, 11:01",
        "59 s": "Sat 28/11/2026, 11:59",
        "6 d": "Sun 22/11/2026, 12:00",
        "60 m": "Sat 28/11/2026, 11:00",
        "60 s": "Sat 28/11/2026, 11:59",
        "7 d": "Sat 21/11/2026, 12:00",
        "future": "Sat 28/11/2026, 12:01",
        "invalid": "throws",
      }
    `);
  });

  it('fullDate (en-US, UTC)', () => {
    expect(table((ms) => fullDate(NOW - ms, { locale: 'en-US', timeZone: 'UTC' })))
      .toMatchInlineSnapshot(`
      {
        "0 s": "Nov 28, 2026, 12:00 PM",
        "2 d": "Nov 26, 2026, 12:00 PM",
        "23 h": "Nov 27, 2026, 1:00 PM",
        "24 h": "Nov 27, 2026, 12:00 PM",
        "30 d": "Oct 29, 2026, 12:00 PM",
        "360 d": "Dec 3, 2025, 12:00 PM",
        "365 d": "Nov 28, 2025, 12:00 PM",
        "59 m": "Nov 28, 2026, 11:01 AM",
        "59 s": "Nov 28, 2026, 11:59 AM",
        "6 d": "Nov 22, 2026, 12:00 PM",
        "60 m": "Nov 28, 2026, 11:00 AM",
        "60 s": "Nov 28, 2026, 11:59 AM",
        "7 d": "Nov 21, 2026, 12:00 PM",
        "future": "Nov 28, 2026, 12:01 PM",
        "invalid": "Invalid Date",
      }
    `);
  });
});
