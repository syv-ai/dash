import { describe, expect, it } from 'vitest';
import { launchBounds, minWindowSize } from '../launchBounds';

describe('launchBounds', () => {
  it("takes the work area's height but a gap at each end, centred across at the launch width", () => {
    expect(launchBounds({ x: 0, y: 25, width: 2560, height: 1415 })).toEqual({
      x: 520,
      y: 49,
      width: 1520,
      height: 1367,
    });
  });

  it('opens on a second display at its own origin', () => {
    expect(launchBounds({ x: -1920, y: 0, width: 1920, height: 1080 })).toEqual({
      x: -1720,
      y: 24,
      width: 1520,
      height: 1032,
    });
  });

  it('fills a display narrower than the launch width', () => {
    expect(launchBounds({ x: 0, y: 25, width: 1280, height: 700 })).toEqual({
      x: 0,
      y: 49,
      width: 1280,
      height: 652,
    });
  });

  it('opens taller than its least height on a small display, so it can shrink', () => {
    const workArea = { x: 0, y: 0, width: 1280, height: 720 };
    const min = minWindowSize(workArea, { zoomFactor: 1, frameWidth: 0 });
    expect(launchBounds(workArea).height).toBeGreaterThan(min.height);
  });
});

describe('minWindowSize', () => {
  const wide = { x: 0, y: 0, width: 2560, height: 1415 };

  it("holds the shell's floor, its CSS px scaled by the zoom", () => {
    expect(minWindowSize(wide, { zoomFactor: 1, frameWidth: 0 })).toEqual({
      width: 392,
      height: 400,
    });
    expect(minWindowSize(wide, { zoomFactor: 1.2, frameWidth: 0 })).toEqual({
      width: 471,
      height: 400,
    });
  });

  it("adds a framed window's frame, as the floor is the page's", () => {
    expect(minWindowSize(wide, { zoomFactor: 1, frameWidth: 16 })).toEqual({
      width: 408,
      height: 400,
    });
  });

  it('is the work area where that is smaller', () => {
    expect(
      minWindowSize({ x: 0, y: 25, width: 400, height: 300 }, { zoomFactor: 2, frameWidth: 0 }),
    ).toEqual({
      width: 400,
      height: 300,
    });
  });
});
