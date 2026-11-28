import { afterEach, describe, expect, it, vi } from 'vitest';

const e = vi.hoisted(() => ({
  windows: [] as unknown[],
  listeners: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('electron', () => ({
  app: { focus: vi.fn() },
  BrowserWindow: { getAllWindows: () => e.windows },
  ipcMain: {
    on: (channel: string, fn: (...args: unknown[]) => void) => e.listeners.set(channel, fn),
    removeListener: (channel: string) => e.listeners.delete(channel),
  },
}));

import { ACCESS_ANSWER_CHANNEL, askInWindow } from '../accessPrompt';

/** A window whose renderer takes the ask, or fails to. */
function windowThat(send: (channel: string, payload: { id: string }) => void) {
  return {
    isDestroyed: () => false,
    isMinimized: () => false,
    show: vi.fn(),
    focus: vi.fn(),
    webContents: { send },
  };
}

afterEach(() => {
  e.windows = [];
  e.listeners.clear();
  vi.restoreAllMocks();
});

describe('askInWindow', () => {
  it("resolves the renderer's answer to its ask", async () => {
    e.windows = [
      windowThat((_channel, { id }) =>
        queueMicrotask(() => e.listeners.get(ACCESS_ANSWER_CHANNEL)!({}, { id, allowed: true })),
      ),
    ];
    await expect(askInWindow()).resolves.toBe(true);
    expect(e.listeners.has(ACCESS_ANSWER_CHANNEL)).toBe(false);
  });

  it('denies at once when the ask does not reach the window', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    e.windows = [
      windowThat(() => {
        throw new Error('render frame disposed');
      }),
    ];
    await expect(askInWindow()).resolves.toBe(false);
    expect(e.listeners.has(ACCESS_ANSWER_CHANNEL)).toBe(false);
  });

  it('denies when Dash has no window', async () => {
    await expect(askInWindow()).resolves.toBe(false);
  });
});
