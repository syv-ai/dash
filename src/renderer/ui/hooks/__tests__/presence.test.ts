import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPresence } from '../usePresence';

const MS = 320;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createPresence', () => {
  it('mounts as it opens and unmounts once the exit has run', () => {
    const onMounted = vi.fn();
    const p = createPresence(MS, onMounted);
    p.set(true);
    expect(onMounted.mock.calls).toEqual([[true]]);
    p.set(false);
    vi.advanceTimersByTime(MS - 1);
    expect(onMounted.mock.calls).toEqual([[true]]);
    vi.advanceTimersByTime(1);
    expect(onMounted.mock.calls).toEqual([[true], [false]]);
  });

  it('stays mounted when it opens again during the exit', () => {
    const onMounted = vi.fn();
    const p = createPresence(MS, onMounted);
    p.set(true);
    p.set(false);
    vi.advanceTimersByTime(MS / 2);
    p.set(true);
    vi.advanceTimersByTime(MS * 2);
    expect(onMounted.mock.calls).toEqual([[true]]);
  });

  it('times the exit from the first close, and reports each change once', () => {
    const onMounted = vi.fn();
    const p = createPresence(MS, onMounted);
    p.set(false);
    expect(vi.getTimerCount()).toBe(0);
    p.set(true);
    p.set(true);
    p.set(false);
    vi.advanceTimersByTime(MS / 2);
    p.set(false);
    vi.advanceTimersByTime(MS / 2);
    expect(onMounted.mock.calls).toEqual([[true], [false]]);
  });

  it('drops a pending unmount when disposed', () => {
    const onMounted = vi.fn();
    const p = createPresence(MS, onMounted);
    p.set(true);
    p.set(false);
    p.dispose();
    vi.advanceTimersByTime(MS);
    expect(onMounted.mock.calls).toEqual([[true]]);
  });
});
