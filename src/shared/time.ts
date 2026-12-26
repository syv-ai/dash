/**
 * Every relative-time, duration and date format Dash shows, in both
 * processes. Numbers are epoch milliseconds; `now` is always passed in (no
 * hidden clock), so callers and tests choose it.
 */

/**
 * A moment: epoch ms, a Date, or a date string: ISO, or SQLite's
 * `CURRENT_TIMESTAMP` (`YYYY-MM-DD HH:MM:SS`), which is UTC with no zone mark.
 */
export type Moment = number | Date | string;

/** The locale and zone a clock time is read in; both default to the system's. */
export interface ClockOptions {
  locale?: string;
  timeZone?: string;
}

const MS_PER_S = 1000;
// In seconds:
const MIN = 60;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/** SQLite's `CURRENT_TIMESTAMP`: UTC, but `Date` would read it as local time. */
const SQLITE_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/;

function parseString(value: string): Date {
  return new Date(SQLITE_UTC.test(value) ? `${value.replace(' ', 'T')}Z` : value);
}

/** A DB timestamp as a Date: ISO strings, or SQLite's UTC `CURRENT_TIMESTAMP`;
 *  null when it is empty or unparseable. */
export function parseDbTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = parseString(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The moment in epoch ms; NaN when it is unknown (falsy or unparseable). */
function toMs(at: Moment): number {
  if (!at) return NaN;
  if (typeof at === 'number') return at;
  return (typeof at === 'string' ? parseString(at) : at).getTime();
}

/** Whole seconds from `at` to `now`, a future `at` clamped to 0; NaN when unknown. */
function secondsSince(at: Moment, now: number): number {
  return Math.max(0, Math.floor((now - toMs(at)) / MS_PER_S));
}

type Unit = 's' | 'm' | 'h' | 'd' | 'mo' | 'y';

/** The largest unit that fits `s` seconds, and how many of it. */
function bucket(s: number): [n: number, unit: Unit] {
  if (s < MIN) return [s, 's'];
  if (s < HOUR) return [Math.floor(s / MIN), 'm'];
  if (s < DAY) return [Math.floor(s / HOUR), 'h'];
  if (s < MONTH) return [Math.floor(s / DAY), 'd'];
  if (s < YEAR) return [Math.floor(s / MONTH), 'mo'];
  return [Math.floor(s / YEAR), 'y'];
}

/**
 * A compact age, no "ago": `45s`, `12m`, `3h`, `5d`, `8mo`, `2y` (a blame
 * gutter, a commit row's trailing age). '' for an unknown moment.
 */
export function age(at: Moment, now: number): string {
  const s = secondsSince(at, now);
  if (Number.isNaN(s)) return '';
  const [n, unit] = bucket(s);
  return `${n}${unit}`;
}

const LONG_UNIT: Record<Exclude<Unit, 's'>, string> = {
  m: 'minute',
  h: 'hour',
  d: 'day',
  mo: 'month',
  y: 'year',
};

/**
 * How long ago a moment was. `short`: `just now` under a minute, then `12m
 * ago`, `3h ago`, `5d ago`, `8mo ago`, `2y ago`. `long`, the spoken form:
 * `just now`, `1 minute ago`, `3 hours ago`, `yesterday`, `2 days ago`, `1
 * month ago`, `2 years ago`. `exact`, for a timeline's two points: `Now`
 * under 5 s, else the `duration` with "ago" (`40 s ago`, `1 h 20 min ago`).
 * A future moment clamps to now; '' for an unknown one.
 */
export function ago(at: Moment, now: number, style: 'short' | 'long' | 'exact' = 'short'): string {
  const ms = toMs(at);
  if (Number.isNaN(ms)) return '';
  if (style === 'exact') return now - ms < 5 * MS_PER_S ? 'Now' : `${duration(now - ms)} ago`;
  const s = secondsSince(ms, now);
  if (s < MIN) return 'just now';
  const [n, unit] = bucket(s);
  if (style === 'short') return `${n}${unit} ago`;
  if (unit === 'd' && n === 1) return 'yesterday';
  const word = LONG_UNIT[unit as Exclude<Unit, 's'>];
  return `${n} ${word}${n === 1 ? '' : 's'} ago`;
}

/** An elapsed duration, rounded: `40 s`, `12 min`, `1 h`, `1 h 20 min`. */
export function duration(ms: number): string {
  const s = Math.round(ms / MS_PER_S);
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** How long something has run, counting as it is watched: `40s`, `1m 5s`, `1h 2m`. */
export function runningTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / MS_PER_S));
  if (s < 60) return `${s}s`;
  const min = Math.floor(s / 60);
  return min < 60 ? `${min}m ${s % 60}s` : `${Math.floor(min / 60)}h ${min % 60}m`;
}

/** A span ahead, to the minute: `30m`, `2h 10m`, `2d 3h`, `3d`. */
export function span(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${min % 60}m`;
  const d = Math.floor(h / 24);
  return h % 24 > 0 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** A moment's time of day, in the user's locale: `09:05`, `9:05 AM` (a message's time). */
export function timeOfDay(at: Moment, { locale, timeZone }: ClockOptions = {}): string {
  return toDate(at).toLocaleTimeString(locale, { timeZone, timeStyle: 'short' });
}

/** The day a moment falls on, in the user's locale: `Thursday, November 26, 2026`. */
export function fullDay(at: Moment, { locale, timeZone }: ClockOptions = {}): string {
  return toDate(at).toLocaleDateString(locale, { timeZone, dateStyle: 'full' });
}

function toDate(at: Moment): Date {
  if (at instanceof Date) return at;
  return typeof at === 'string' ? parseString(at) : new Date(at);
}

/**
 * A moment in full with its weekday, in the user's locale: `Thu 26/11/2026,
 * 09:00` (a reset time, a PR's date). Throws on an invalid date.
 */
export function dateTime(at: Moment, { locale, timeZone }: ClockOptions = {}): string {
  const d = toDate(at);
  const weekday = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short' }).format(d);
  const when = new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);
  return `${weekday} ${when}`;
}

/**
 * A moment in full, medium date and short time, in the user's locale: `Nov
 * 28, 2026, 9:05 AM` (a commit's date, a task's created time). `Invalid
 * Date` for an invalid one.
 */
export function fullDate(at: Moment, { locale, timeZone }: ClockOptions = {}): string {
  return toDate(at).toLocaleString(locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
}
