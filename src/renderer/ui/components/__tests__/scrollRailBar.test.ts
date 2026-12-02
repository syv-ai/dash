import { describe, expect, it } from 'vitest';
import { SCROLL_RAIL_BAR_MIN_PX, SCROLL_RAIL_HIT_MIN_PX, scrollRailBar } from '../scrollRailBar';

describe('scrollRailBar', () => {
  it('draws a long stretch at its true height', () => {
    expect(scrollRailBar(0.1, 0.2, 500)).toEqual({ top: 50, height: 100 });
  });

  it('never draws under the least height, centred on the stretch', () => {
    // One line of a 10,000-line file: a twentieth of a rail pixel.
    const bar = scrollRailBar(0.5, 0.0001, 500);
    expect(bar.height).toBe(SCROLL_RAIL_BAR_MIN_PX);
    expect(bar.top + bar.height / 2).toBeCloseTo(250.025);
  });

  it('draws a point (a deletion) at the least height', () => {
    expect(scrollRailBar(0.4, 0, 500)).toEqual({ top: 196, height: SCROLL_RAIL_BAR_MIN_PX });
  });

  it('stays inside the rail at either end', () => {
    expect(scrollRailBar(0, 0, 500)).toEqual({ top: 0, height: SCROLL_RAIL_BAR_MIN_PX });
    expect(scrollRailBar(1, 0, 500)).toEqual({
      top: 500 - SCROLL_RAIL_BAR_MIN_PX,
      height: SCROLL_RAIL_BAR_MIN_PX,
    });
    expect(scrollRailBar(0, 1, 500)).toEqual({ top: 0, height: 500 });
  });

  it('takes its own least for the hit box', () => {
    expect(scrollRailBar(0.5, 0, 500, SCROLL_RAIL_HIT_MIN_PX).height).toBe(SCROLL_RAIL_HIT_MIN_PX);
  });
});
