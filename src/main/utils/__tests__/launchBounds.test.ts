import { describe, expect, it } from 'vitest';
import { launchBounds, minWindowSize } from '../launchBounds';

describe('launchBounds', () => {
  it("takes the work area's whole height, centred across at the launch width", () => {
    expect(launchBounds({ x: 0, y: 25, width: 2560, height: 1415 })).toEqual({
      x: 520,
      y: 25,
      width: 1520,
      height: 1415,
    });
  });

  it('opens on a second display at its own origin', () => {
    expect(launchBounds({ x: -1920, y: 0, width: 1920, height: 1080 })).toEqual({
      x: -1720,
      y: 0,
      width: 1520,
      height: 1080,
    });
  });

  it('fills a display narrower than the launch width', () => {
    expect(launchBounds({ x: 0, y: 25, width: 1280, height: 700 })).toEqual({
      x: 0,
      y: 25,
      width: 1280,
      height: 700,
    });
  });
});

describe('minWindowSize', () => {
  it('is the layout floor, or the work area where that is smaller', () => {
    expect(minWindowSize({ x: 0, y: 0, width: 2560, height: 1415 })).toEqual({
      width: 1200,
      height: 800,
    });
    expect(minWindowSize({ x: 0, y: 25, width: 1280, height: 700 })).toEqual({
      width: 1200,
      height: 700,
    });
  });
});
