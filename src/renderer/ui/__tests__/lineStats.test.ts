import { describe, expect, it } from 'vitest';
import { lineStatsWidth } from '../LineStats';

describe('lineStatsWidth', () => {
  it("fits the widest row's pair, signs and the space between included", () => {
    expect(
      lineStatsWidth([
        { additions: 7, deletions: 1200 },
        { additions: 128, deletions: 3 },
      ]),
    ).toEqual(8);
  });

  it('adds no space for a one-sided row, and no width for none', () => {
    expect(lineStatsWidth([{ additions: 128, deletions: 0 }])).toEqual(4);
    expect(lineStatsWidth([{ additions: null, deletions: null }])).toEqual(0);
    expect(lineStatsWidth([])).toEqual(0);
  });
});
