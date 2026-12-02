import { describe, it, expect } from 'vitest';
import type { Projection } from '@renderer/state/runtime';
import {
  CLOSE_AT_PCT,
  formatAverage,
  formatProjection,
  formatRate,
  formatRateFigure,
  paceOutlook,
  pressingPace,
} from '../paceView';

const MIN = 60_000;
const HOUR = 60 * MIN;

describe('pressingPace', () => {
  const projection = (toLimitMs: number | null, atResetPct = 50): Projection => ({
    perHour: 1,
    toLimitMs,
    resetsInMs: HOUR,
    atResetPct,
  });
  const pace = (perHour: number | null, p: Projection | null) => ({ perHour, projection: p });

  it('is null when no limit has a barometer reading', () => {
    expect(pressingPace({})).toBeNull();
    expect(pressingPace({ fiveHour: pace(null, projection(HOUR)) })).toBeNull();
  });

  it('picks the limit its average pace takes to 100 % soonest, showing its barometer', () => {
    const got = pressingPace({
      fiveHour: pace(10, projection(5 * HOUR)),
      sevenDay: pace(1, projection(2 * HOUR)),
    });
    expect(got).toEqual({ limit: 'sevenDay', perHour: 1, projection: projection(2 * HOUR) });
  });

  it('prefers a limit that will be reached over one that resets first', () => {
    const got = pressingPace({
      fiveHour: pace(30, projection(null)),
      sevenDay: pace(1, projection(40 * HOUR)),
    });
    expect(got?.limit).toBe('sevenDay');
  });

  it('picks the one that comes closest to its limit when both reset first', () => {
    const got = pressingPace({
      fiveHour: pace(9, projection(null, 60)),
      sevenDay: pace(0.5, projection(null, 92)),
    });
    expect(got?.limit).toBe('sevenDay');
  });

  it('ranks a limit with no projection yet last', () => {
    const got = pressingPace({ fiveHour: pace(9, null), sevenDay: pace(0.5, projection(null)) });
    expect(got?.limit).toBe('sevenDay');
    expect(pressingPace({ fiveHour: pace(9, null) })?.projection).toBeNull();
  });
});

describe('paceOutlook', () => {
  const at = (atResetPct: number) => paceOutlook({ atResetPct });

  it('is clear while the window would reset below the close mark', () => {
    expect(at(0)).toBe('clear');
    expect(at(CLOSE_AT_PCT - 0.01)).toBe('clear');
  });

  it('is close from the mark up to exactly 100 % at the reset', () => {
    expect(at(CLOSE_AT_PCT)).toBe('close');
    expect(at(100)).toBe('close');
  });

  it('is over once the limit comes before the reset', () => {
    expect(at(100.01)).toBe('over');
    expect(at(Infinity)).toBe('over');
  });
});

describe('formatting', () => {
  it('shows small rates with one decimal and larger ones whole', () => {
    expect(formatRate(0.44)).toBe('+0.4%/h');
    expect(formatRate(6.04)).toBe('+6%/h');
    expect(formatRate(12.6)).toBe('+13%/h');
    expect(formatRateFigure(6.04)).toBe('+6%');
  });

  it('shows an average pace unsigned, to two places under 1', () => {
    expect(formatAverage(0.56)).toBe('0.56%/h');
    expect(formatAverage(0.5)).toBe('0.5%/h');
    expect(formatAverage(2.54)).toBe('2.5%/h');
    expect(formatAverage(12.6)).toBe('13%/h');
  });

  it('says where the average pace leads, and the time to the reset', () => {
    const clear = { perHour: 0.56, toLimitMs: null, resetsInMs: 68 * HOUR, atResetPct: 94.08 };
    expect(formatProjection(clear)).toBe('0.56%/h → ~94% at reset; TTR 2d 20h');
    const over = {
      perHour: 12,
      toLimitMs: 2 * HOUR + 10 * MIN,
      resetsInMs: 3 * HOUR + 44 * MIN,
      atResetPct: 130,
    };
    expect(formatProjection(over)).toBe('12%/h → 100% in 2h 10m; TTR 3h 44m');
  });
});
