import { span } from '@shared/time';
import { formatTtr } from '@renderer/lib';
import {
  LOOK_BACK_MS,
  type LimitKey,
  type LimitPaces,
  type Projection,
} from '@renderer/state/runtime';

/*
 * How the usage row shows a pace: which limit's to show, how it looks against
 * its window, and its figures. The paces themselves are runtime's (`limitPaces`).
 */

/**
 * How a pace looks against its window, by the used % it projects for the
 * reset (`atResetPct`): `over` past 100 (the limit comes before the reset),
 * `close` from CLOSE_AT_PCT up to 100, `clear` below.
 */
export type PaceOutlook = 'clear' | 'close' | 'over';

/** From this projected % at the reset, a pace is close to its limit. */
export const CLOSE_AT_PCT = 85;

export function paceOutlook(projection: Pick<Projection, 'atResetPct'>): PaceOutlook {
  if (projection.atResetPct > 100) return 'over';
  return projection.atResetPct >= CLOSE_AT_PCT ? 'close' : 'clear';
}

/** The pace the row shows: a limit with a barometer reading. */
export interface PressingPace {
  limit: LimitKey;
  perHour: number;
  projection: Projection | null;
}

/**
 * The pace worth showing when there is room for one, among the limits with a
 * barometer reading, by their projections: the limit reached soonest, else
 * (all reset first) the one that comes closest to its limit by its reset; a
 * limit with no projection yet last. Null when no limit is rising.
 */
export function pressingPace(paces: LimitPaces): PressingPace | null {
  let best: PressingPace | null = null;
  for (const limit of Object.keys(LOOK_BACK_MS) as LimitKey[]) {
    const pace = paces[limit];
    if (!pace || pace.perHour === null) continue;
    if (!best || morePressing(pace.projection, best.projection)) {
      best = { limit, perHour: pace.perHour, projection: pace.projection };
    }
  }
  return best;
}

function morePressing(a: Projection | null, b: Projection | null): boolean {
  if (!a || !b) return !b && !!a;
  if (a.toLimitMs !== null && b.toLimitMs !== null) return a.toLimitMs < b.toLimitMs;
  if (a.toLimitMs !== null || b.toLimitMs !== null) return a.toLimitMs !== null;
  return a.atResetPct > b.atResetPct;
}

/** "+6%/h"; under 10, one decimal ("+0.4%/h", "+2.5%/h"). */
export function formatRate(perHour: number): string {
  return `${formatRateFigure(perHour)}${RATE_UNIT}`;
}

/** A rate's unit, which the row sets apart from its figure. */
export const RATE_UNIT = '/h';

/** A rate without its unit: "+6%", "+0.4%". */
export function formatRateFigure(perHour: number): string {
  const n = perHour < 10 ? Math.round(perHour * 10) / 10 : Math.round(perHour);
  return `+${n}%`;
}

/** An average pace, unsigned: "0.56%/h" under 1, "2.5%/h" under 10, else whole. */
export function formatAverage(perHour: number): string {
  const places = perHour < 1 ? 2 : perHour < 10 ? 1 : 0;
  return `${Number(perHour.toFixed(places))}%/h`;
}

/** The average pace and where it leads: "0.56%/h → ~94% at reset; TTR 2d 20h",
 *  or "12%/h → 100% in 2h 10m; TTR 3h 44m" when the limit comes first. */
export function formatProjection(p: Projection): string {
  const where =
    p.toLimitMs !== null
      ? `100% in ${span(p.toLimitMs)}`
      : `~${Math.round(p.atResetPct)}% at reset`;
  return `${formatAverage(p.perHour)} → ${where}; ${formatTtr(p.resetsInMs)}`;
}
