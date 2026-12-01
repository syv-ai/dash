import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { platformModule, runInit } from '../module';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('platformModule', () => {
  it('clears the performance measures every minute in dev, until torn down', () => {
    const clearMeasures = vi.spyOn(performance, 'clearMeasures');
    const stop = runInit(platformModule.init);

    vi.advanceTimersByTime(60_000);
    expect(clearMeasures).toHaveBeenCalledTimes(1);

    stop();
    vi.advanceTimersByTime(60_000);
    expect(clearMeasures).toHaveBeenCalledTimes(1);
  });

  it('keeps clearing while the window is hidden', () => {
    vi.stubGlobal('document', {
      hidden: true,
      visibilityState: 'hidden',
      hasFocus: () => false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const clearMeasures = vi.spyOn(performance, 'clearMeasures');
    const stop = runInit(platformModule.init);

    vi.advanceTimersByTime(60_000);
    expect(clearMeasures).toHaveBeenCalledTimes(1);
    stop();
  });
});
