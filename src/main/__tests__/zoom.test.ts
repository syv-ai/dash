import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '/nowhere' },
  BrowserWindow: { getAllWindows: () => [] },
  screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 2560, height: 1415 } }) },
}));
// No stored level: the default, one step in (×1.095), whose floor is 430 px.
vi.mock('../zoomLevel', async (actual) => ({
  ...(await actual<typeof import('../zoomLevel')>()),
  readZoomLevel: () => 0.5,
}));

import { applyZoom } from '../zoom';

/** A window `size` wide and tall, its page `frame` px narrower (Windows and Linux draw one). */
function fakeWindow(size: [number, number], frame = 0) {
  const win = {
    size,
    min: [0, 0],
    webContents: { setZoomLevel: vi.fn(), on: vi.fn() },
    getBounds: () => ({ x: 0, y: 0, width: win.size[0], height: win.size[1] }),
    getContentBounds: () => ({ x: 0, y: 0, width: win.size[0] - frame, height: win.size[1] }),
    setMinimumSize: (w: number, h: number) => void (win.min = [w, h]),
    setSize: (w: number, h: number) => void (win.size = [w, h]),
  };
  return win;
}

describe('applyZoom', () => {
  beforeEach(() => vi.clearAllMocks());

  it("holds the window to the shell's floor at its zoom", () => {
    const win = fakeWindow([1520, 1000]);
    applyZoom(win as never);
    expect(win.min).toEqual([430, 800]);
  });

  it('adds the frame of a framed window to its least width', () => {
    const win = fakeWindow([1520, 1000], 16);
    applyZoom(win as never);
    expect(win.min).toEqual([446, 800]);
  });

  it('grows a window the new least size leaves smaller, keeping what already fits', () => {
    const win = fakeWindow([400, 1000]);
    applyZoom(win as never);
    expect(win.size).toEqual([430, 1000]);
  });
});
