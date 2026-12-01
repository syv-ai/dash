import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { platformModule, runInit } from '../module';

const devMemoryReport = vi.fn();
const document = {
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  getElementsByTagName: () => ({ length: 3 }),
};

beforeEach(() => {
  vi.useFakeTimers();
  devMemoryReport.mockReset();
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    electronAPI: { devMemoryReport, devMemoryEvent: vi.fn() },
  });
  vi.stubGlobal('document', document);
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
      ...document,
      hidden: true,
      visibilityState: 'hidden',
      hasFocus: () => false,
    });
    const clearMeasures = vi.spyOn(performance, 'clearMeasures');
    const stop = runInit(platformModule.init);

    vi.advanceTimersByTime(60_000);
    expect(clearMeasures).toHaveBeenCalledTimes(1);
    stop();
  });

  it('sends the memory log a report every minute in dev, with the measures the clear found', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(new Array(42));
    vi.spyOn(performance, 'clearMeasures').mockImplementation(() => {});
    const stop = runInit(platformModule.init);

    vi.advanceTimersByTime(120_000);
    expect(devMemoryReport).toHaveBeenCalledTimes(2);
    expect(devMemoryReport.mock.lastCall?.[0]).toMatchObject({ domNodes: 3, measuresAtClear: 42 });

    stop();
    vi.advanceTimersByTime(60_000);
    expect(devMemoryReport).toHaveBeenCalledTimes(2);
  });
});
