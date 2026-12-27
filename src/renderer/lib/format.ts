/** Renderer display formatters: presentation only, so not in src/shared. */

import type { LineRange } from '@shared/lineRange';
import { dateTime, span, type ClockOptions } from '@shared/time';

const TOKEN_UNITS = ['', 'k', 'M', 'B', 'T'] as const;

/**
 * `n` in the largest token unit that keeps it below 1000, rounded to
 * `places(value)` decimals (always 0 for a plain count). The unit is picked
 * after rounding, so a count that rounds up to 1000 of one unit reads as 1 of
 * the next (999_999 → 1M, never 1000k). Past trillions it stays in `T`.
 */
function inTokenUnits(
  n: number,
  places: (value: number) => number,
): { value: number; places: number; unit: string } {
  let value = n;
  for (let unit = 0; ; unit++) {
    const p = unit === 0 ? 0 : places(value);
    const rounded = Math.round(value * 10 ** p) / 10 ** p;
    if (rounded < 1000 || unit === TOKEN_UNITS.length - 1) {
      return { value: rounded, places: p, unit: TOKEN_UNITS[unit] ?? '' };
    }
    value /= 1000;
  }
}

/**
 * Compact token count, at most three significant figures: one decimal below
 * 10 of a unit (`1.5k`, `2.4M`, `1.2B`), whole numbers above (`12k`, `120B`),
 * a trailing `.0` dropped (`1k`).
 */
export function formatTokens(n: number): string {
  const { value, unit } = inTokenUnits(n, (v) => (v < 10 ? 1 : 0));
  return `${value}${unit}`;
}

/**
 * Token count to two decimals in its unit (`2.21B`, `1.05M`, `12.34k`),
 * trailing zeros kept so the width holds steady as it climbs (`1.00M`); a
 * plain count below 1000. For the task header, where the count is watched.
 */
export function formatTokensPrecise(n: number): string {
  const { value, places, unit } = inTokenUnits(n, () => 2);
  return `${value.toFixed(places)}${unit}`;
}

/** Dollar cost: cents below $100 (`$4.32`), whole dollars at or above (`$123`). */
export function formatCost(n: number): string {
  if (n >= 100) return `$${Math.round(n)}`;
  return `$${n.toFixed(2)}`;
}

/** What "TTR" stands for, for a tooltip that shows one. */
export const TTR_MEANING = 'TTR = Time To Reset.';

/** The time to a reset `ms` ahead, bare: "2d 20h"; "now" once it is due. */
export function formatTimeLeft(ms: number): string {
  return ms <= 0 ? 'now' : span(ms);
}

/** The time to a reset `ms` ahead, "TTR 2d 20h"; "TTR now" once it is due. */
export function formatTtr(ms: number): string {
  return `TTR ${formatTimeLeft(ms)}`;
}

/** Relative reset time from an epoch-seconds timestamp: `now`, `in 30m`, `in 2d 3h`. */
export function formatResetTime(epochSeconds: number, nowMs = Date.now()): string {
  if (!epochSeconds) return '';
  const diffMs = epochSeconds * 1000 - nowMs;
  return diffMs <= 0 ? 'now' : `in ${span(diffMs)}`;
}

/** When an epoch-seconds timestamp falls, in full (`dateTime`); '' for 0 (none known). */
export function formatResetAt(epochSeconds: number, clock?: ClockOptions): string {
  return epochSeconds ? dateTime(epochSeconds * 1000, clock) : '';
}

/** A count and its noun: `1 file`, `3 files`; `many` for a noun not made plural by an s. */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/** Lines as a label names them: `L3`, or `L3–7` for a range. */
export function lineLabel({ start, end }: LineRange): string {
  return start === end ? `L${start}` : `L${start}–${end}`;
}
