export interface RateLimitInfo {
  usedPercentage: number;
  /** When this rate limit window resets. Epoch seconds (NOT milliseconds). */
  resetsAt: number;
  /** The account hit this limit (`UsageLimitHit`): it reads full until it resets. */
  reached?: true;
}

export interface RateLimits {
  fiveHour?: RateLimitInfo;
  sevenDay?: RateLimitInfo;
}

/** An account's limits: null for one it has with no window running, absent for one it never reported. */
export type AccountLimits = { [K in keyof RateLimits]?: RateLimitInfo | null };

/** What main holds of one of Dash's accounts (shared/accounts). */
export interface AccountReading {
  limits: AccountLimits;
  /** When a reply last brought its figures, epoch ms; null for those an older Dash saved. */
  heardAt: number | null;
  /** Stands for who is signed in, while Dash runs: another number is another login. */
  login: number;
}

/**
 * A usage limit the account has hit (a StopFailure `rate_limit`), held in
 * main until the window resets, auto-resume fires or a turn succeeds.
 */
export interface UsageLimitHit {
  /** The window that was hit; null when Dash can't tell (a "usage limit"). */
  limit: keyof RateLimits | null;
  /** When it resets, epoch seconds; 0 when unknown. */
  resetsAt: number;
  /** When it was hit, epoch ms. */
  hitAt: number;
}

export const LIMIT_KEYS = ['fiveHour', 'sevenDay'] as const satisfies ReadonlyArray<
  keyof RateLimits
>;
/** A window's reset time varies a little between reports; this close is the same window. */
const SAME_WINDOW_S = 60;

/** Whether two readings of one limit are of the same window. */
export function sameWindow(
  a: Pick<RateLimitInfo, 'resetsAt'>,
  b: Pick<RateLimitInfo, 'resetsAt'>,
): boolean {
  return Math.abs(a.resetsAt - b.resetsAt) <= SAME_WINDOW_S;
}

/** Whether two readings say the same of the same window. */
export function sameReading(a: RateLimitInfo, b: RateLimitInfo | null | undefined): boolean {
  return !!b && sameWindow(a, b) && a.usedPercentage === b.usedPercentage;
}

/** At or above this a window counts as the one a limit hit that names none was on. */
const NEAR_LIMIT_PCT = 90;

/** The window closest to full, when it is at least NEAR_LIMIT_PCT; else null. */
export function nearestLimit(limits: AccountLimits | undefined): keyof RateLimits | null {
  let best: keyof RateLimits | null = null;
  for (const key of LIMIT_KEYS) {
    const pct = limits?.[key]?.usedPercentage ?? -1;
    if (pct >= NEAR_LIMIT_PCT && (best === null || pct > limits![best]!.usedPercentage)) best = key;
  }
  return best;
}

/**
 * The limits as shown while the account is at a limit: the hit window full,
 * flagged `reached`, with the hit's reset time, until that passes. The statusLine re-runs on a
 * new assistant message, not on a failed request, so its reading can sit at
 * 97% while the limit is hit. A hit on an unknown window changes nothing.
 */
export function withLimitHit(
  limits: AccountLimits | undefined,
  hit: UsageLimitHit | null,
  nowMs: number,
): AccountLimits | undefined {
  if (!hit?.limit) return limits;
  const resetsAt = hit.resetsAt || limits?.[hit.limit]?.resetsAt || 0;
  // Past its reset (main's timer runs late after a sleep): over.
  if (resetsAt && resetsAt * 1000 <= nowMs) return limits;
  return { ...limits, [hit.limit]: { usedPercentage: 100, resetsAt, reached: true } };
}

/**
 * A reset time as a clock reads it, in the user's locale: "20:40", with its
 * weekday when it is most of a day away or more ("Sat 20:40").
 */
export function resetClock(
  epochSeconds: number,
  nowMs: number,
  { locale, timeZone }: { locale?: string; timeZone?: string } = {},
): string {
  const at = new Date(epochSeconds * 1000);
  const far = epochSeconds * 1000 - nowMs > 20 * 3_600_000;
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    ...(far ? { weekday: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
}
