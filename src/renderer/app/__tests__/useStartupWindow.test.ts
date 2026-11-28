import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const { useStartupWindow } = await import('../useStartupWindow');

let now = 0;
beforeEach(() => {
  vi.useFakeTimers();
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useStartupWindow', () => {
  it('is open within the window from load and closes once, on time', async () => {
    now = 1_000;
    const h = renderHook(() => useStartupWindow(3_000));
    expect(h.result).toBe(true);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(h.result).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.result).toBe(false);
  });

  it('is closed for good when mounted after the window', async () => {
    now = 5_000;
    const h = renderHook(() => useStartupWindow(3_000));
    expect(h.result).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmount clears the deadline', () => {
    now = 0;
    const h = renderHook(() => useStartupWindow(3_000));
    h.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
