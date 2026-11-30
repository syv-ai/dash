import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clock, createClock, type WindowActivity } from '../clock';

/** A window whose visibility and focus the test flips by hand. */
function fakeWindow(state = { visible: true, focused: true }) {
  const listeners = new Set<() => void>();
  const activity: WindowActivity = {
    visible: () => state.visible,
    focused: () => state.focused,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const set = (next: Partial<typeof state>) => {
    Object.assign(state, next);
    listeners.forEach((listener) => listener());
  };
  return { clock: createClock(activity), set, listeners };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('clock.every', () => {
  it('two every() of one period share one timer', () => {
    const win = fakeWindow();
    const a = vi.fn();
    const b = vi.fn();
    win.clock.every(5000, a);
    vi.advanceTimersByTime(2000);
    win.clock.every(5000, b);
    expect(vi.getTimerCount()).toBe(1);
    // b joined mid-period and ticks with a, not 5 s after it subscribed.
    vi.advanceTimersByTime(3000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    win.clock.every(1000, vi.fn());
    expect(vi.getTimerCount()).toBe(2);
  });

  it('hidden pauses, visible fires once if a tick was missed', () => {
    const win = fakeWindow();
    const tick = vi.fn();
    win.clock.every(5000, tick);
    win.set({ visible: false });
    vi.advanceTimersByTime(60_000);
    expect(tick).not.toHaveBeenCalled();

    win.set({ visible: true });
    expect(tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('coming back without a missed tick fires nothing extra', () => {
    const win = fakeWindow();
    const tick = vi.fn();
    win.clock.every(5000, tick);
    win.set({ visible: false });
    vi.advanceTimersByTime(1000);
    win.set({ visible: true });
    win.set({ visible: true });
    expect(tick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4000);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('away between two ticks and back: no read at once, the next tick is the next read', () => {
    const win = fakeWindow();
    const poll = vi.fn();
    win.clock.every(5000, poll, { pauseWhen: 'unfocused' });
    vi.advanceTimersByTime(1000);
    win.set({ focused: false });
    vi.advanceTimersByTime(3000);
    win.set({ focused: true });
    expect(poll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('a catch-up just before the shared tick stands in for it', () => {
    const win = fakeWindow();
    const poll = vi.fn();
    win.clock.every(5000, poll, { pauseWhen: 'unfocused' });
    win.set({ focused: false });
    vi.advanceTimersByTime(9990);
    win.set({ focused: true });
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10);
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('a catch-up early in the period does not cost the tick that follows', () => {
    const win = fakeWindow();
    const poll = vi.fn();
    win.clock.every(5000, poll, { pauseWhen: 'unfocused' });
    win.set({ focused: false });
    vi.advanceTimersByTime(5100);
    win.set({ focused: true });
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4900);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('a reader unsubscribed by an earlier reader in the same tick does not run', () => {
    const win = fakeWindow();
    const later = vi.fn();
    let stopLater = () => {};
    win.clock.every(1000, () => stopLater());
    stopLater = win.clock.every(1000, later);
    vi.advanceTimersByTime(1000);
    expect(later).not.toHaveBeenCalled();
  });

  it('a reader that joins a shared timer gets its first tick with the others, however soon', () => {
    const win = fakeWindow();
    win.clock.every(5000, () => {});
    vi.advanceTimersByTime(4999);
    const joined = vi.fn();
    win.clock.every(5000, joined);
    vi.advanceTimersByTime(1);
    expect(joined).toHaveBeenCalledTimes(1);
  });

  it('starts paused when the window opens hidden', () => {
    const win = fakeWindow({ visible: false, focused: false });
    const tick = vi.fn();
    win.clock.every(5000, tick);
    vi.advanceTimersByTime(20_000);
    expect(tick).not.toHaveBeenCalled();
    win.set({ visible: true });
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("pauseWhen 'unfocused' also holds back while another app is in front", () => {
    const win = fakeWindow();
    const shown = vi.fn();
    const poll = vi.fn();
    win.clock.every(5000, shown);
    win.clock.every(5000, poll, { pauseWhen: 'unfocused' });
    win.set({ focused: false });
    vi.advanceTimersByTime(10_000);
    expect(shown).toHaveBeenCalledTimes(2);
    expect(poll).not.toHaveBeenCalled();
    win.set({ focused: true });
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("pauseWhen 'never' keeps ticking while hidden", () => {
    const win = fakeWindow();
    const tick = vi.fn();
    win.clock.every(5000, tick, { pauseWhen: 'never' });
    win.set({ visible: false, focused: false });
    vi.advanceTimersByTime(15_000);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it('the last unsubscribe clears the timer and stops listening to the window', () => {
    const win = fakeWindow();
    const a = vi.fn();
    const stopA = win.clock.every(5000, a);
    const stopB = win.clock.every(5000, vi.fn());
    stopA();
    stopA();
    expect(vi.getTimerCount()).toBe(1);
    expect(win.listeners.size).toBe(1);
    stopB();
    expect(vi.getTimerCount()).toBe(0);
    expect(win.listeners.size).toBe(0);
    vi.advanceTimersByTime(20_000);
    expect(a).not.toHaveBeenCalled();
  });

  it('a reader that throws does not stop the others', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const win = fakeWindow();
    const after = vi.fn();
    win.clock.every(1000, () => {
      throw new Error('bad reader');
    });
    win.clock.every(1000, after);
    vi.advanceTimersByTime(1000);
    expect(after).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe('clock', () => {
  it('everyMinute runs as each minute turns, not 60 s from the call, until stopped', () => {
    vi.setSystemTime(new Date('2026-01-01T10:00:20Z'));
    const fn = vi.fn();
    const stop = clock.everyMinute(fn);
    vi.advanceTimersByTime(39_999);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after runs once, unless cancelled', () => {
    const ran = vi.fn();
    const cancelled = vi.fn();
    clock.after(500, ran);
    clock.after(500, cancelled)();
    vi.advanceTimersByTime(500);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
  });

  it('now follows the (fake) system time; without a window it counts as in front', () => {
    vi.setSystemTime(1_700_000_000_000);
    expect(clock.now()).toBe(1_700_000_000_000);
    const tick = vi.fn();
    const stop = clock.every(1000, tick);
    vi.advanceTimersByTime(1000);
    expect(tick).toHaveBeenCalledTimes(1);
    stop();
  });
});
