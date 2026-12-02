import { afterEach, describe, expect, it, vi } from 'vitest';

const e = vi.hoisted(() => ({ windows: [] as unknown[] }));

vi.mock('electron', () => ({
  app: { focus: vi.fn() },
  BrowserWindow: { getAllWindows: () => e.windows },
}));

import { answerOrchestratorAccess, askInWindow } from '../accessPrompt';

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
  vi.restoreAllMocks();
});

describe('askInWindow', () => {
  it("resolves the renderer's answer to its ask, and no other's", async () => {
    e.windows = [
      windowThat((_channel, { id }) =>
        queueMicrotask(() => {
          answerOrchestratorAccess({ id: 'another', allowed: false });
          answerOrchestratorAccess({ id, allowed: true });
        }),
      ),
    ];
    await expect(askInWindow()).resolves.toBe(true);
  });

  it('denies at once when the ask does not reach the window', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    e.windows = [
      windowThat(() => {
        throw new Error('render frame disposed');
      }),
    ];
    await expect(askInWindow()).resolves.toBe(false);
  });

  it('denies when Dash has no window', async () => {
    await expect(askInWindow()).resolves.toBe(false);
  });
});
