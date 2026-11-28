import { describe, expect, it, vi } from 'vitest';
import { abortError, createGeneration, isAbortError, singleFlight } from '../flight';

describe('createGeneration', () => {
  it('a later begin makes the earlier token stale and aborts its signal', () => {
    const generation = createGeneration();
    const first = generation.begin();
    expect(first.current).toBe(true);
    const second = generation.begin();
    expect(first.current).toBe(false);
    expect(first.signal.aborted).toBe(true);
    expect(isAbortError(first.signal.reason)).toBe(true);
    expect(second.current).toBe(true);
    expect(second.signal.aborted).toBe(false);
  });

  it('end makes the outstanding token stale without a new run', () => {
    const generation = createGeneration();
    const token = generation.begin();
    generation.end();
    expect(token.current).toBe(false);
    expect(token.signal.aborted).toBe(true);
    expect(generation.begin().current).toBe(true);
  });

  it('isAbortError tells superseded from failed', () => {
    expect(isAbortError(abortError())).toBe(true);
    expect(isAbortError(new Error('offline'))).toBe(false);
    expect(isAbortError(undefined)).toBe(false);
  });
});

describe('singleFlight', () => {
  it('a call while one is in flight joins it; a call after it settled runs again', async () => {
    let release!: (value: string) => void;
    const work = vi.fn(() => new Promise<string>((resolve) => (release = resolve)));
    const flight = singleFlight(work);

    const first = flight.run('k');
    const joined = flight.run('k');
    expect(work).toHaveBeenCalledTimes(1);
    expect(flight.busy('k')).toBe(true);
    release('done');
    expect(await first).toBe('done');
    expect(await joined).toBe('done');
    expect(flight.busy('k')).toBe(false);

    void flight.run('k');
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('keys are independent, and a failure frees the key', async () => {
    const work = vi.fn(async (key: { id: string }) => {
      if (key.id === 'bad') throw new Error('no');
      return key.id;
    });
    const flight = singleFlight(work, (key) => key.id);
    const bad = flight.run({ id: 'bad' });
    expect(await flight.run({ id: 'good' })).toBe('good');
    await expect(bad).rejects.toThrow('no');
    expect(flight.busy({ id: 'bad' })).toBe(false);
  });
});
