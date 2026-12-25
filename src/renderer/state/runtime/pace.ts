import {
  sameReading,
  sameWindow,
  type AccountLimits,
  type RateLimitInfo,
  type RateLimits,
} from '@shared/rateLimits';

/*
 * Pace, in two parts. The barometer: how fast a usage limit is
 * being used right now (%/hour over a short trailing look-back). The
 * projection: the window's own average pace so far (used % over the time
 * since it started, idle time included) and where that pace leads by the
 * reset, which sets the colour. Readings are kept in memory per limit window;
 * a new window (another reset time) or a falling % starts the history over.
 */

/** One reading of a limit's used %, at epoch ms. */
export interface UsageSample {
  at: number;
  pct: number;
}

/** Recent readings of one limit window, which its reset time identifies. */
export interface LimitHistory {
  /** Epoch seconds, as in RateLimitInfo. */
  resetsAt: number;
  /** Oldest first, spaced at least SAMPLE_GAP_MS apart except the newest. */
  samples: UsageSample[];
}

export type LimitKey = keyof RateLimits;
export type LimitHistories = Partial<Record<LimitKey, LimitHistory>>;

/** Where a limit's window is heading at its own average pace so far. */
export interface Projection {
  /** The window's average: used % over the hours since it started. */
  perHour: number;
  /** Time until 100 % at this pace; null when the window resets first. */
  toLimitMs: number | null;
  resetsInMs: number;
  /** The used % the window would reach at its reset at this pace (over 100:
   *  the limit comes first). */
  atResetPct: number;
}

/** One limit's pace: the barometer and the projection, each null while it
 *  has too little to go on. */
export interface Pace {
  /** %/hour over the look-back (`LOOK_BACK_MS`); null with too few readings
   *  or while the % isn't rising. */
  perHour: number | null;
  /** Null without a reset time, or under MIN_ELAPSED_MS into the window. */
  projection: Projection | null;
}

/** Each reported limit's pace. */
export type LimitPaces = Partial<Record<LimitKey, Pace>>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How far back the barometer looks. The weekly % moves slowly, so it looks further. */
export const LOOK_BACK_MS: Record<LimitKey, number> = {
  fiveHour: 30 * MINUTE,
  sevenDay: HOUR,
};
/** Each limit's whole window: it started this long before its reset. */
export const LIMIT_WINDOW_MS: Record<LimitKey, number> = {
  fiveHour: 5 * HOUR,
  sevenDay: 7 * 24 * HOUR,
};
/** Less of the window gone than this is too little to average over. */
export const MIN_ELAPSED_MS = 15 * MINUTE;
/** The window's first and last readings must be at least this far apart. */
export const MIN_SPAN_MS = 5 * MINUTE;
/** A reading this close to the one before it replaces it (bounds the history). */
export const SAMPLE_GAP_MS = 15_000;
/** Slower than this (%/h) is not rising. */
const MIN_RATE = 0.05;

/** The history with `info` read at `now` added, and readings older than the window dropped. */
export function recordSample(
  history: LimitHistory | undefined,
  info: RateLimitInfo,
  now: number,
  windowMs: number,
): LimitHistory {
  const sample = { at: now, pct: info.usedPercentage };
  const last = history?.samples.at(-1);
  const newWindow = !history || !sameWindow(history, info);
  if (newWindow || !last || sample.pct < last.pct) {
    return { resetsAt: info.resetsAt, samples: [sample] };
  }
  const kept = history.samples.filter((s) => now - s.at <= windowMs);
  // The newest reading is provisional until the gap after the one before it fills.
  const [prev, newest] = kept.slice(-2);
  if (prev && newest && newest.at - prev.at < SAMPLE_GAP_MS) kept.pop();
  kept.push(sample);
  return { resetsAt: history.resetsAt, samples: kept };
}

/**
 * Every limit in `limits` recorded into `histories`; limits not reported keep
 * theirs. A history starts with the first reading other than the one `before`:
 * that may be one main saved an earlier run, and taken as read now it would make
 * the next look like a sudden climb.
 */
export function recordLimits(
  histories: LimitHistories,
  { limits, before }: { limits: AccountLimits; before: AccountLimits | undefined },
  now: number,
): LimitHistories {
  const next = { ...histories };
  for (const key of Object.keys(LOOK_BACK_MS) as LimitKey[]) {
    const info = limits[key];
    if (!info) continue;
    const moved = before && !sameReading(info, before[key]);
    if (histories[key] || moved)
      next[key] = recordSample(histories[key], info, now, LOOK_BACK_MS[key]);
  }
  return next;
}

/** %/hour over the trailing window, or null without two readings MIN_SPAN_MS apart. */
export function ratePerHour(
  history: LimitHistory | undefined,
  now: number,
  windowMs: number,
): number | null {
  const recent = history?.samples.filter((s) => now - s.at <= windowMs) ?? [];
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last || first === last) return null;
  const span = last.at - first.at;
  if (span < MIN_SPAN_MS) return null;
  return (last.pct - first.pct) / (span / HOUR);
}

/**
 * Where the window's average pace so far (used % since it started, `windowMs`
 * before its reset) takes the limit by the reset. Null without a reset time
 * or under MIN_ELAPSED_MS in.
 */
export function projectAverage(
  info: RateLimitInfo,
  now: number,
  windowMs: number,
): Projection | null {
  if (!info.resetsAt) return null;
  const resetsInMs = Math.max(0, info.resetsAt * 1000 - now);
  const elapsedMs = windowMs - resetsInMs;
  if (elapsedMs < MIN_ELAPSED_MS) return null;
  const used = info.usedPercentage;
  const perHour = used / (elapsedMs / HOUR);
  const toLimitMs = perHour > 0 ? (Math.max(0, 100 - used) / perHour) * HOUR : Infinity;
  return {
    perHour,
    toLimitMs: toLimitMs >= resetsInMs ? null : toLimitMs,
    resetsInMs,
    atResetPct: used + perHour * (resetsInMs / HOUR),
  };
}

/** Each reported limit's pace at `now`. */
export function limitPaces(
  histories: LimitHistories,
  limits: AccountLimits,
  now: number,
): LimitPaces {
  const out: LimitPaces = {};
  for (const key of Object.keys(LOOK_BACK_MS) as LimitKey[]) {
    const info = limits[key];
    if (!info) continue;
    const rate = ratePerHour(histories[key], now, LOOK_BACK_MS[key]);
    out[key] = {
      perHour: rate !== null && rate >= MIN_RATE ? rate : null,
      projection: projectAverage(info, now, LIMIT_WINDOW_MS[key]),
    };
  }
  return out;
}
