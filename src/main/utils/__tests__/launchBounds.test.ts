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
  const wide = { x: 0, y: 0, width: 2560, height: 1415 };

  it("holds the shell's floor, its CSS px scaled by the zoom", () => {
    expect(minWindowSize(wide, 0)).toEqual({ width: 392, height: 800 });
    // Dash's default level, one step in (×1.095).
    expect(minWindowSize(wide, 0.5)).toEqual({ width: 430, height: 800 });
    expect(minWindowSize(wide, -1)).toEqual({ width: 327, height: 800 });
  });

  it('is the work area where that is smaller', () => {
    expect(minWindowSize({ x: 0, y: 25, width: 400, height: 700 }, 2)).toEqual({
      width: 400,
      height: 700,
    });
  });
});
