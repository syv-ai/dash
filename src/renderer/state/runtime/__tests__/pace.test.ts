import { describe, it, expect } from 'vitest';
import {
  LOOK_BACK_MS,
  LIMIT_WINDOW_MS,
  MIN_ELAPSED_MS,
  limitPaces,
  projectAverage,
  ratePerHour,
  recordLimits,
  recordSample,
  type LimitHistory,
} from '../pace';

const MIN = 60_000;
const HOUR = 60 * MIN;
const WINDOW = 30 * MIN;
const T0 = 1_800_000_000_000;
/** Resets 5 h after T0, in epoch seconds. */
const RESETS = T0 / 1000 + 5 * 3600;

/** Readings of `pcts` taken every `stepMs` from T0. */
function history(pcts: number[], stepMs: number, resetsAt = RESETS): LimitHistory {
  let h: LimitHistory | undefined;
  pcts.forEach((pct, i) => {
    h = recordSample(h, { usedPercentage: pct, resetsAt }, T0 + i * stepMs, WINDOW);
  });
  return h!;
}

describe('recordSample', () => {
  it('starts over when the window resets', () => {
    const h = recordSample(
      history([10, 20], 10 * MIN),
      { usedPercentage: 30, resetsAt: RESETS + 5 * 3600 },
      T0 + 20 * MIN,
      WINDOW,
    );
    expect(h.samples).toEqual([{ at: T0 + 20 * MIN, pct: 30 }]);
  });

  it('keeps the window when sessions report a reset time a few seconds apart', () => {
    const h = recordSample(
      history([10], MIN),
      { usedPercentage: 12, resetsAt: RESETS + 2 },
      T0 + 10 * MIN,
      WINDOW,
    );
    expect(h.samples).toHaveLength(2);
  });

  it('starts over when the % drops', () => {
    expect(history([40, 41, 3], 10 * MIN).samples).toEqual([{ at: T0 + 20 * MIN, pct: 3 }]);
  });

  it('drops readings older than the window', () => {
    const h = history([1, 2, 3, 4, 5], 10 * MIN);
    expect(h.samples.map((s) => s.pct)).toEqual([2, 3, 4, 5]);
  });

  it('thins readings that arrive close together, keeping the first and the latest', () => {
    const h = history([1, 1, 1, 2, 2, 2, 3], 5_000);
    expect(h.samples[0]).toEqual({ at: T0, pct: 1 });
    expect(h.samples.at(-1)).toEqual({ at: T0 + 30_000, pct: 3 });
    expect(h.samples.length).toBeLessThan(7);
  });
});

describe('ratePerHour', () => {
  it('is the change per hour between the first and last readings in the window', () => {
    expect(ratePerHour(history([10, 11, 13], 10 * MIN), T0 + 20 * MIN, WINDOW)).toBeCloseTo(9);
  });

  it('needs two readings at least 5 minutes apart', () => {
    expect(ratePerHour(history([10], MIN), T0, WINDOW)).toBeNull();
    expect(ratePerHour(history([10, 12], 4 * MIN), T0 + 4 * MIN, WINDOW)).toBeNull();
    expect(ratePerHour(history([10, 12], 5 * MIN), T0 + 5 * MIN, WINDOW)).toBeCloseTo(24);
  });

  it('ignores readings that have aged out of the window since', () => {
    expect(ratePerHour(history([10, 12], 10 * MIN), T0 + 45 * MIN, WINDOW)).toBeNull();
  });
});

describe('projectAverage', () => {
  const WEEK = LIMIT_WINDOW_MS.sevenDay;
  /** A weekly window `usedPercentage` in, resetting `resetsInH` hours after T0. */
  const weekly = (usedPercentage: number, resetsInH: number) =>
    projectAverage({ usedPercentage, resetsAt: T0 / 1000 + resetsInH * 3600 }, T0, WEEK);

  it('carries the average pace so far on to the reset', () => {
    // 56 % used, resets in 68 h, so 100 h gone: 0.56 %/h, ~94 % at the reset.
    const p = weekly(56, 68);
    expect(p).toEqual({
      perHour: expect.closeTo(0.56),
      toLimitMs: null,
      resetsInMs: 68 * HOUR,
      atResetPct: expect.closeTo(94.08),
    });
  });

  it('gives the time to 100 % when the limit comes before the reset', () => {
    // 5-hour window, 2 h gone with 80 % used: 40 %/h, 20 points left → 30 min.
    const p = projectAverage(
      { usedPercentage: 80, resetsAt: T0 / 1000 + 3 * 3600 },
      T0,
      LIMIT_WINDOW_MS.fiveHour,
    );
    expect(p?.toLimitMs).toBeCloseTo(30 * MIN);
    expect(p?.atResetPct).toBeCloseTo(200);
  });

  it('reads an idle window as a pace of 0', () => {
    expect(weekly(0, 100)).toMatchObject({ perHour: 0, toLimitMs: null, atResetPct: 0 });
  });

  it('needs MIN_ELAPSED_MS of the window gone', () => {
    const justIn = (WEEK - MIN_ELAPSED_MS) / HOUR;
    expect(weekly(1, justIn)).not.toBeNull();
    expect(weekly(1, justIn + 1 / 60)).toBeNull();
    // A reset further off than the window is long: none of it gone.
    expect(weekly(1, WEEK / HOUR + 1)).toBeNull();
  });

  it('is null without a reset time', () => {
    expect(projectAverage({ usedPercentage: 40, resetsAt: 0 }, T0, WEEK)).toBeNull();
  });
});

describe('recordLimits', () => {
  it('records each reported limit over its own window and keeps the others', () => {
    const at = (pct: number) => ({ usedPercentage: pct, resetsAt: RESETS });
    const before = { fiveHour: at(0), sevenDay: at(4) };
    const limits = { fiveHour: at(1), sevenDay: at(5) };
    const first = recordLimits({}, { limits, before }, T0);
    const later = T0 + LOOK_BACK_MS.fiveHour + MIN;
    const next = recordLimits(first, { limits: { fiveHour: at(2) }, before: limits }, later);
    // The 5-hour reading at T0 aged out of its 30-minute window; weekly is untouched.
    expect(next.fiveHour?.samples.map((s) => s.pct)).toEqual([2]);
    expect(next.sevenDay).toBe(first.sevenDay);
  });
});

describe('limitPaces', () => {
  it('reads each reported limit, barometer and projection apart', () => {
    const histories = { fiveHour: history([10, 12, 14], 10 * MIN) };
    const paces = limitPaces(
      histories,
      {
        fiveHour: { usedPercentage: 14, resetsAt: RESETS },
        sevenDay: { usedPercentage: 3, resetsAt: RESETS },
      },
      T0 + 20 * MIN,
    );
    expect(paces.fiveHour?.perHour).toBeCloseTo(12);
    // Resets 5 h after T0: 20 min of the window gone.
    expect(paces.fiveHour?.projection?.perHour).toBeCloseTo(14 / (20 / 60));
    // No reading since Dash started: nothing to climb from, but an average so far.
    expect(paces.sevenDay?.perHour).toBeNull();
    expect(paces.sevenDay?.projection).not.toBeNull();
  });

  it('looks back 30 minutes on the 5-hour limit and an hour on the weekly', () => {
    expect(LOOK_BACK_MS).toEqual({ fiveHour: 30 * MIN, sevenDay: HOUR });
  });

  it('leaves out a barometer that is not rising, keeping the projection', () => {
    const histories = { fiveHour: history([20, 20, 20], 10 * MIN) };
    const limits = { fiveHour: { usedPercentage: 20, resetsAt: RESETS } };
    const paces = limitPaces(histories, limits, T0 + 20 * MIN);
    expect(paces.fiveHour?.perHour).toBeNull();
    expect(paces.fiveHour?.projection).not.toBeNull();
  });
});
