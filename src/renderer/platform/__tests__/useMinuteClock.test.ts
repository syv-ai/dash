import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '../../stores/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('../../stores/__tests__/helpers/hookHarness')).fakeReact,
);

const { useMinuteClock } = await import('../useMinuteClock');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:20Z'));
});
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe('useMinuteClock (8.2 replaces it with useNow)', () => {
  it('reads the time at mount and ticks as each minute turns, not 60s from mount', async () => {
    const h = renderHook(() => useMinuteClock());
    const start = h.result;
    expect(start).toBe(Date.parse('2026-01-01T10:00:20Z'));
    await vi.advanceTimersByTimeAsync(39_999);
    expect(h.result).toBe(start);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.result).toBe(Date.parse('2026-01-01T10:01:00Z'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.result).toBe(Date.parse('2026-01-01T10:02:00Z'));
  });

  it('unmount stops the ticking', async () => {
    const h = renderHook(() => useMinuteClock());
    h.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
