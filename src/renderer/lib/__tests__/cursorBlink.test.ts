import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLINK_FOR_MS, CursorBlink } from '../cursorBlink';

describe('CursorBlink', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const moving = () => false;
  const after = (ms: number, fn: () => void) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  };

  it('blinks on a wake, then holds the cursor still once the time passes', () => {
    const set = vi.fn();
    const blink = new CursorBlink(set, after, moving);
    blink.wake();
    expect(set).toHaveBeenLastCalledWith(true);
    vi.advanceTimersByTime(BLINK_FOR_MS);
    expect(set).toHaveBeenLastCalledWith(false);
  });

  it('starts the time over on each wake, and sets the cursor only when it changes', () => {
    const set = vi.fn();
    const blink = new CursorBlink(set, after, moving);
    blink.wake();
    vi.advanceTimersByTime(BLINK_FOR_MS - 1);
    blink.wake();
    vi.advanceTimersByTime(BLINK_FOR_MS - 1);
    expect(set.mock.calls).toEqual([[true]]);
    vi.advanceTimersByTime(1);
    expect(set.mock.calls).toEqual([[true], [false]]);
  });

  it('leaves the cursor as it is once disposed', () => {
    const set = vi.fn();
    const blink = new CursorBlink(set, after, moving);
    blink.wake();
    blink.dispose();
    vi.advanceTimersByTime(BLINK_FOR_MS);
    expect(set.mock.calls).toEqual([[true]]);
  });

  it('never blinks under reduced motion', () => {
    const set = vi.fn();
    const blink = new CursorBlink(set, after, () => true);
    blink.wake();
    vi.advanceTimersByTime(BLINK_FOR_MS);
    expect(set).not.toHaveBeenCalled();
  });
});
