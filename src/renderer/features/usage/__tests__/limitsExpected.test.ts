import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RateLimits } from '@shared/rateLimits';
import type { ContextUsage } from '@shared/statusLine';

/* Whether the next start waits for the limits: learnt from this run's status lines. */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    runtime: createStore(() => ({
      rateLimits: undefined as RateLimits | undefined,
      contextUsage: {} as Record<string, ContextUsage>,
    })),
  };
});
vi.mock('@renderer/state/runtime', () => ({ useRuntime: s.runtime }));

const { createMemoryStorage, runInit, storage } = await import('@renderer/platform');
const { LIMITS_EXPECTED, LIMITS_WAIT_MS, limitsExpectedModule } = await import('../limitsExpected');

const limits = { fiveHour: { usedPercentage: 10 } } as unknown as RateLimits;
const usage = { percentage: 3 } as unknown as ContextUsage;
const stored = () => storage.get(LIMITS_EXPECTED);

let stop: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as unknown as { window: unknown }).window = { localStorage: createMemoryStorage() };
  s.runtime.setState({ rateLimits: undefined, contextUsage: {} });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('LIMITS_EXPECTED', () => {
  it('round-trips', () => {
    storage.set(LIMITS_EXPECTED, false);
    expect(stored()).toBe(false);
    storage.set(LIMITS_EXPECTED, true);
    expect(stored()).toBe(true);
  });

  it('a bad stored value falls back to expecting them', () => {
    expect(stored()).toBe(true);
    window.localStorage.setItem(LIMITS_EXPECTED.name, 'garbage');
    expect(stored()).toBe(true);
  });
});

describe('limitsExpectedModule', () => {
  it('expects the limits once they arrive', () => {
    storage.set(LIMITS_EXPECTED, false);
    stop = runInit(limitsExpectedModule.init);
    s.runtime.setState({ rateLimits: limits });
    expect(stored()).toBe(true);
  });

  it('stops expecting them once the wait is over and a status line came without them', () => {
    stop = runInit(limitsExpectedModule.init);
    s.runtime.setState({ contextUsage: { t1: usage } });
    expect(stored()).toBe(true);
    vi.advanceTimersByTime(LIMITS_WAIT_MS);
    expect(stored()).toBe(false);
  });

  it('a status line after the wait still counts', () => {
    stop = runInit(limitsExpectedModule.init);
    vi.advanceTimersByTime(LIMITS_WAIT_MS);
    expect(stored()).toBe(true);
    s.runtime.setState({ contextUsage: { t1: usage } });
    expect(stored()).toBe(false);
  });

  it('writes only when the answer changes, not on every status line', () => {
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    stop = runInit(limitsExpectedModule.init);
    vi.advanceTimersByTime(LIMITS_WAIT_MS);
    for (let i = 1; i <= 5; i++)
      s.runtime.setState({ contextUsage: { t1: { percentage: i } as unknown as ContextUsage } });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(stored()).toBe(false);
    for (let i = 1; i <= 5; i++) {
      s.runtime.setState({ rateLimits: { ...limits, n: i } as unknown as RateLimits });
    }
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(stored()).toBe(true);
  });

  it('a wait with no status line leaves the answer as it was', () => {
    storage.set(LIMITS_EXPECTED, false);
    stop = runInit(limitsExpectedModule.init);
    vi.advanceTimersByTime(LIMITS_WAIT_MS);
    expect(stored()).toBe(false);
  });
});
