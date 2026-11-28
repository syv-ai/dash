import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWatch } from '../watch';

/** A watch that logs each start and stop, per key. */
function logged(lingerMs?: number) {
  const log: string[] = [];
  const watch = createWatch<string>({
    key: (key) => key,
    start: (key) => {
      log.push(`start ${key}`);
      return () => log.push(`stop ${key}`);
    },
    lingerMs,
  });
  return { watch, log };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createWatch', () => {
  it('start runs on 0→1 only, stop on 1→0 only', () => {
    const { watch, log } = logged();
    const first = watch.acquire('k');
    const second = watch.acquire('k');
    expect(log).toEqual(['start k']);
    expect(watch.count('k')).toBe(2);

    first();
    vi.runAllTimers();
    expect(log).toEqual(['start k']);
    second();
    expect(log).toEqual(['start k']); // never in the tick of the release
    vi.runAllTimers();
    expect(log).toEqual(['start k', 'stop k']);
    expect(watch.count('k')).toBe(0);

    watch.acquire('k');
    expect(log).toEqual(['start k', 'stop k', 'start k']);
  });

  it('acquire, release, acquire in one tick runs start once and no stop', () => {
    const { watch, log } = logged();
    watch.acquire('k')();
    watch.acquire('k');
    vi.runAllTimers();
    expect(log).toEqual(['start k']);
  });

  it('release before an async start resolves stops right after it', async () => {
    const log: string[] = [];
    let started!: (stop: () => void) => void;
    const watch = createWatch<string>({
      key: (key) => key,
      start: () => {
        log.push('start');
        return new Promise<() => void>((resolve) => (started = resolve));
      },
    });
    watch.acquire('k')();
    vi.runAllTimers();
    expect(log).toEqual(['start']);

    started(() => log.push('stop'));
    await vi.runAllTimersAsync();
    expect(log).toEqual(['start', 'stop']);
  });

  it('start and stop alternate when a re-acquire lands during an async start', async () => {
    const log: string[] = [];
    const starts: Array<(stop: () => void) => void> = [];
    const watch = createWatch<string>({
      key: (key) => key,
      start: () => {
        const n = starts.length + 1;
        log.push(`start ${n}`);
        return new Promise<() => void>((resolve) =>
          starts.push(() => resolve(() => log.push(`stop ${n}`))),
        );
      },
    });
    watch.acquire('k')();
    vi.runAllTimers(); // released while starting
    const again = watch.acquire('k'); // wanted again before the start resolved
    starts[0]!(() => {});
    await vi.runAllTimersAsync();
    expect(log).toEqual(['start 1']); // the one start serves the new holder

    again();
    await vi.runAllTimersAsync();
    expect(log).toEqual(['start 1', 'stop 1']);
  });

  it('release twice is one release', () => {
    const { watch, log } = logged();
    const first = watch.acquire('k');
    watch.acquire('k');
    first();
    first();
    vi.runAllTimers();
    expect(watch.count('k')).toBe(1);
    expect(log).toEqual(['start k']);
  });

  it('re-acquire within lingerMs cancels the stop', () => {
    const { watch, log } = logged(500);
    watch.acquire('k')();
    vi.advanceTimersByTime(499);
    const again = watch.acquire('k');
    vi.advanceTimersByTime(5000);
    expect(log).toEqual(['start k']);

    again();
    vi.advanceTimersByTime(499);
    expect(log).toEqual(['start k']);
    vi.advanceTimersByTime(1);
    expect(log).toEqual(['start k', 'stop k']);
  });

  it('two keys are independent', () => {
    const { watch, log } = logged();
    const a = watch.acquire('a');
    watch.acquire('b');
    a();
    vi.runAllTimers();
    expect(log).toEqual(['start a', 'start b', 'stop a']);
    expect(watch.count('b')).toBe(1);
  });

  it('a start that fails is tried again by the next holder', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail = true;
    const start = vi.fn(async () => {
      if (fail) throw new Error('no');
    });
    const watch = createWatch<string>({ key: (key) => key, start });
    watch.acquire('k');
    await vi.runAllTimersAsync();
    expect(error).toHaveBeenCalled();

    fail = false;
    watch.acquire('k');
    expect(start).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});
