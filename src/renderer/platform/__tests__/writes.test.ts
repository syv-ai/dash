import { describe, expect, it, vi } from 'vitest';

vi.mock('../toast', () => ({ toast: { offer: vi.fn() } }));

const { keyedQueue, offerMine, writeStamps } = await import('../writes');
const { toast } = await import('../toast');

/** A promise and the calls that settle it. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('keyedQueue', () => {
  it('starts a job at once with nothing in flight for its key', () => {
    const queue = keyedQueue();
    const job = vi.fn(() => Promise.resolve());
    void queue.run('a', job);
    expect(job).toHaveBeenCalledTimes(1);
  });

  it("runs one key's jobs one after another, and other keys' beside them", async () => {
    const queue = keyedQueue();
    const first = deferred<string>();
    const order: string[] = [];
    const a1 = queue.run('a', () => first.promise);
    const a2 = queue.run('a', async () => {
      order.push('a2');
      return 'a2';
    });
    const b = queue.run('b', async () => {
      order.push('b');
      return 'b';
    });
    await flush();
    expect(order).toEqual(['b']);
    first.resolve('a1');
    expect(await a1).toBe('a1');
    expect(await a2).toBe('a2');
    expect(await b).toBe('b');
    expect(order).toEqual(['b', 'a2']);
  });

  it('runs the next job after one that failed, and hands the failure to its caller', async () => {
    const queue = keyedQueue();
    const failing = queue.run('a', () => Promise.reject(new Error('refused')));
    const next = queue.run('a', () => Promise.resolve('next'));
    await expect(failing).rejects.toThrow('refused');
    expect(await next).toBe('next');
  });

  it('settles a job that throws at once as one that rejects, in either path', async () => {
    const queue = keyedQueue();
    const boom = (): Promise<void> => {
      throw new Error('at once');
    };
    const first = queue.run('a', boom);
    const second = queue.run('a', boom);
    await expect(first).rejects.toThrow('at once');
    await expect(second).rejects.toThrow('at once');
  });

  it('starts at once again once the key has drained', async () => {
    const queue = keyedQueue();
    await queue.run('a', () => Promise.resolve());
    await flush();
    const job = vi.fn(() => Promise.resolve());
    void queue.run('a', job);
    expect(job).toHaveBeenCalledTimes(1);
  });
});

describe('writeStamps', () => {
  it('a read asked before a write is stale; one asked after it, once answered, is not', () => {
    const stamps = writeStamps();
    const before = stamps.ask('t');
    const done = stamps.begin('t');
    expect(stamps.stale('t', before)).toBe(true);
    const after = stamps.ask('t');
    expect(stamps.stale('t', after)).toBe(true); // the write is unanswered still
    done();
    expect(stamps.stale('t', after)).toBe(false);
    expect(stamps.stale('t', before)).toBe(true);
  });

  it('keeps keys apart', () => {
    const stamps = writeStamps();
    const asked = stamps.ask('t1');
    stamps.begin('t2');
    expect(stamps.stale('t1', asked)).toBe(false);
  });

  it('settles once every write begun is answered, each answer counted once', async () => {
    const stamps = writeStamps();
    await stamps.settled('t'); // none open: at once
    const one = stamps.begin('t');
    const two = stamps.begin('t');
    const settled = vi.fn();
    void stamps.settled('t').then(settled);
    one();
    one();
    await flush();
    expect(settled).not.toHaveBeenCalled();
    two();
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);
  });
});

describe('writeStamps.send', () => {
  it('sends at once, and counts the write answered however it ends', async () => {
    const stamps = writeStamps();
    const call = vi.fn(() => {
      throw new Error('bridge gone');
    });
    stamps.send('t', call);
    expect(call).toHaveBeenCalledTimes(1);
    expect(stamps.stale('t', 0)).toBe(true);
    await stamps.settled('t');
    expect(stamps.stale('t', 1)).toBe(false);
  });
});

describe('writeStamps.reask', () => {
  it('reads once, after the writes are answered, however many replies were dropped', async () => {
    const stamps = writeStamps();
    const done = stamps.begin('t');
    const first = vi.fn(() => Promise.resolve());
    const second = vi.fn(() => Promise.resolve());
    const a = stamps.reask('t', first);
    const b = stamps.reask('t', second);
    await flush();
    expect(first).not.toHaveBeenCalled();
    done();
    await Promise.all([a, b]);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    // Answered: a reply dropped later asks again.
    await stamps.reask('t', second);
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('offerMine', () => {
  it('offers the person’s text back in a sticky toast, the quote cut to a line', () => {
    const use = vi.fn();
    offerMine('Changed first', { key: 'k', quote: 'x'.repeat(100), whose: 'Theirs', use });
    const [title, o] = vi.mocked(toast.offer).mock.calls.at(-1)!;
    expect(title).toBe('Changed first');
    expect(o).toMatchObject({
      key: 'k',
      sticky: true,
      description: `Theirs: ${'x'.repeat(80)}…`,
      action: { label: 'Use mine' },
    });
    o.action.onClick();
    expect(use).toHaveBeenCalledTimes(1);
  });

  it('says they cleared it for a null quote', () => {
    offerMine('Cleared', { key: 'k', quote: null, whose: 'Theirs', use: () => {} });
    const [, o] = vi.mocked(toast.offer).mock.calls.at(-1)!;
    expect(o).toMatchObject({ description: 'They cleared it.' });
  });

  it('quotes a short text whole, under the label given', () => {
    offerMine('Deleted', { key: 'k', quote: 'mine', label: 'Restore mine', use: () => {} });
    const [, o] = vi.mocked(toast.offer).mock.calls.at(-1)!;
    expect(o).toMatchObject({ description: 'mine', action: { label: 'Restore mine' } });
  });
});
