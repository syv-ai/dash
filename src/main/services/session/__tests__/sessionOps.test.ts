import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IpcError } from '@main/utils/errors';
import {
  createSessionOps,
  createStartIntents,
  StartDeadlineError,
  SupersededStartError,
} from '../sessionOps';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const DEADLINE_MS = 1_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Let every queued continuation run. */
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('sessionOps', () => {
  it('a start joins the start in flight', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const d = deferred<string>();
    const work = vi.fn(() => d.promise);
    const a = ops.start('t', work);
    const b = ops.start('t', work);
    d.resolve('job-1');
    expect(await a).toBe('job-1');
    expect(await b).toBe('job-1');
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('a stop waits for the start in flight, then runs', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const started = deferred<string>();
    const order: string[] = [];
    void ops.start('t', async () => {
      const job = await started.promise;
      order.push('start');
      return job;
    });
    const stopped = ops.run('t', 'stop', async () => void order.push('stop'));
    await flush();
    expect(order).toEqual([]);
    started.resolve('job-1');
    await stopped;
    expect(order).toEqual(['start', 'stop']);
  });

  it('a start after a stop is queued behind it, not joined to the start before', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const first = deferred<string>();
    const stop = deferred();
    void ops.start('t', () => first.promise);
    void ops.run('t', 'stop', () => stop.promise);
    const second = vi.fn(async () => 'job-2');
    const again = ops.start('t', second);
    first.resolve('job-1');
    await flush();
    expect(second).not.toHaveBeenCalled();
    stop.resolve();
    expect(await again).toBe('job-2');
  });

  it('queueStart runs after the start in flight, and a later start joins it', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const first = deferred<string>();
    void ops.start('t', () => first.promise);
    const restart = vi.fn(async () => 'job-2');
    const queued = ops.queueStart('t', restart);
    const joiner = vi.fn(async () => 'never');
    const joined = ops.start('t', joiner);
    await flush();
    expect(restart).not.toHaveBeenCalled();
    first.resolve('job-1');
    expect(await queued).toBe('job-2');
    expect(await joined).toBe('job-2');
    expect(joiner).not.toHaveBeenCalled();
  });

  it('a start past its deadline rejects and aborts its signal, and the stop behind it runs', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    let signal!: AbortSignal;
    const start = ops.start('t', (s) => {
      signal = s;
      return new Promise<string>(() => {});
    });
    const late = expect(start).rejects.toBeInstanceOf(StartDeadlineError);
    const stop = vi.fn(async () => {});
    void ops.run('t', 'stop', stop);
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    expect(stop).not.toHaveBeenCalled();
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await late;
    expect(signal.aborted).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a queued start can have a longer deadline of its own', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const work = deferred<string>();
    const start = ops.queueStart('t', () => work.promise, { deadlineMs: 2 * DEADLINE_MS });
    await vi.advanceTimersByTimeAsync(2 * DEADLINE_MS - 1);
    work.resolve('job-1');
    expect(await start).toBe('job-1');
  });

  it('the deadline counts from when the start begins, not from when it queued', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const stop = deferred();
    void ops.run('t', 'stop', () => stop.promise);
    const start = ops.start('t', async () => 'job-1');
    await vi.advanceTimersByTimeAsync(2 * DEADLINE_MS);
    stop.resolve();
    expect(await start).toBe('job-1');
  });

  it('no two starts of a task run at once, however long a stop waits', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    let firstDone = false;
    void ops.start('t', () => new Promise<string>(() => {})).catch(() => (firstDone = true));
    void ops.run('t', 'stop', async () => {});
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    let ranBeside = false;
    void ops
      .start('t', async () => {
        ranBeside = !firstDone;
        return 'job-2';
      })
      .catch(() => {});
    await vi.advanceTimersByTimeAsync(10 * DEADLINE_MS);
    expect(ranBeside).toBe(false);
  });

  it('a failed op does not hold up the next', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const failed = ops.start('t', async () => {
      throw new Error('dispatch failed');
    });
    const stop = vi.fn(async () => {});
    const stopped = ops.run('t', 'stop', stop);
    await expect(failed).rejects.toThrow('dispatch failed');
    await stopped;
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("one task's ops never wait for another's", async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    void ops.start('a', () => new Promise<string>(() => {}));
    const stop = vi.fn(async () => {});
    await ops.run('b', 'stop', stop);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('sessionOps removal tombstone', () => {
  it('a task is removing from the remove call until it settles, the wait included', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    const started = deferred<string>();
    const removal = deferred();
    void ops.start('t', () => started.promise);
    const removed = ops.run('t', 'remove', () => removal.promise);
    expect(ops.isRemoving('t')).toBe(true);
    started.resolve('job-1');
    await flush();
    expect(ops.isRemoving('t')).toBe(true);
    removal.resolve();
    await removed;
    expect(ops.isRemoving('t')).toBe(false);
  });

  it('a failed removal ends the tombstone too', async () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    await expect(
      ops.run('t', 'remove', async () => {
        throw new Error('rm failed');
      }),
    ).rejects.toThrow();
    expect(ops.isRemoving('t')).toBe(false);
  });

  it('a stop is no removal', () => {
    const ops = createSessionOps<string>({ startDeadlineMs: DEADLINE_MS });
    void ops.run('t', 'stop', () => new Promise<void>(() => {}));
    expect(ops.isRemoving('t')).toBe(false);
  });
});

describe('start intents', () => {
  it('a kill during a start makes it unwanted', () => {
    const intents = createStartIntents();
    const intent = intents.begin('t');
    intents.supersede('t');
    expect(() => intents.assertWanted(intent)).toThrow(SupersededStartError);
  });

  it('a start begun after the kill is wanted', () => {
    const intents = createStartIntents();
    intents.supersede('t');
    const intent = intents.begin('t');
    expect(() => intents.assertWanted(intent)).not.toThrow();
  });

  it('keeps nothing once its starts have ended, killed or not', () => {
    const intents = createStartIntents();
    const killed = intents.begin('a');
    const kept = intents.begin('b');
    intents.supersede('a');
    intents.supersede('c');
    intents.end(killed);
    intents.end(kept);
    expect(intents.inFlight()).toBe(0);
  });

  it('a superseded start answers as a cancelled request, not a failure', () => {
    const err = new SupersededStartError('t');
    expect(err).toBeInstanceOf(IpcError);
    expect(err.code).toBe('CANCELLED');
  });
});
