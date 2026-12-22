import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
// Transforms the graph at collection, which no test's timeout bounds.
import '../senderWatches';

type Module = typeof import('../senderWatches');
let watches: Module;

beforeEach(async () => {
  vi.resetModules();
  watches = await import('../senderWatches');
});

let nextId = 1;
/** A page's web contents: an id, and the two events the helper listens to. */
function sender() {
  return Object.assign(new EventEmitter(), { id: nextId++ }) as EventEmitter &
    WebContents & { id: number };
}

/** A `start` that counts its starts and stops. */
function counted() {
  const log = { starts: 0, stops: 0 };
  const start = () => {
    log.starts++;
    return () => void log.stops++;
  };
  return { log, start };
}

describe('senderWatches', () => {
  it('a second watch for the same sender and key starts nothing', () => {
    const page = sender();
    const { log, start } = counted();
    watches.watchFor(page, 'ports:t1', start);
    watches.watchFor(page, 'ports:t1', start);
    expect(log).toEqual({ starts: 1, stops: 0 });
    watches.release(page, 'ports:t1');
    expect(log).toEqual({ starts: 1, stops: 1 });
  });

  it('release stops only that key', () => {
    const page = sender();
    const a = counted();
    const b = counted();
    watches.watchFor(page, 'a', a.start);
    watches.watchFor(page, 'b', b.start);
    watches.release(page, 'a');
    expect(a.log.stops).toBe(1);
    expect(b.log.stops).toBe(0);
  });

  it('a release of a key the sender never watched does nothing', () => {
    const page = sender();
    const other = sender();
    const { log, start } = counted();
    watches.watchFor(page, 'k', start);
    watches.release(other, 'k');
    watches.release(page, 'nope');
    expect(log.stops).toBe(0);
  });

  it('did-navigate releases every watch of that sender', () => {
    const page = sender();
    const a = counted();
    const b = counted();
    watches.watchFor(page, 'a', a.start);
    watches.watchFor(page, 'b', b.start);
    page.emit('did-navigate');
    expect([a.log.stops, b.log.stops]).toEqual([1, 1]);
    expect(watches.watchedKeys()).toEqual([]);
  });

  it('after did-navigate the reloaded page watches again from nothing', () => {
    const page = sender();
    const { log, start } = counted();
    watches.watchFor(page, 'k', start);
    page.emit('did-navigate');
    watches.watchFor(page, 'k', start);
    expect(log).toEqual({ starts: 2, stops: 1 });
    page.emit('did-navigate');
    expect(log).toEqual({ starts: 2, stops: 2 });
  });

  it('render-process-gone releases them, and the reload after watches again', () => {
    const page = sender();
    const { log, start } = counted();
    watches.watchFor(page, 'k', start);
    page.emit('render-process-gone');
    expect(log.stops).toBe(1);
    page.emit('did-navigate');
    watches.watchFor(page, 'k', start);
    expect(log).toEqual({ starts: 2, stops: 1 });
  });

  it('destroyed releases them', () => {
    const page = sender();
    const { log, start } = counted();
    watches.watchFor(page, 'k', start);
    page.emit('destroyed');
    expect(log.stops).toBe(1);
    expect(watches.watchedKeys()).toEqual([]);
  });

  it('listens to a sender once, however many keys it watches', () => {
    const page = sender();
    watches.watchFor(page, 'a', counted().start);
    const listeners = page.eventNames().map((e) => page.listenerCount(e));
    for (const key of ['b', 'c']) watches.watchFor(page, key, counted().start);
    page.emit('did-navigate');
    watches.watchFor(page, 'a', counted().start);
    expect(page.eventNames().map((e) => page.listenerCount(e))).toEqual(listeners);
  });

  it('two senders watching one key stop only when both left', () => {
    const one = sender();
    const two = sender();
    const { log, start } = counted();
    watches.watchFor(one, 'k', start);
    watches.watchFor(two, 'k', start);
    expect(log.starts).toBe(1);
    watches.release(one, 'k');
    expect(log.stops).toBe(0);
    two.emit('destroyed');
    expect(log.stops).toBe(1);
  });

  it('a start that throws leaves nothing held, and the next watch tries again', () => {
    const page = sender();
    const boom = vi.fn(() => {
      throw new Error('no folder');
    });
    expect(() => watches.watchFor(page, 'k', boom)).toThrow('no folder');
    expect(watches.watchedKeys()).toEqual([]);
    const { log, start } = counted();
    watches.watchFor(page, 'k', start);
    expect(log.starts).toBe(1);
  });

  it('a stop that throws still forgets the key', () => {
    const page = sender();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    watches.watchFor(page, 'k', () => () => {
      throw new Error('already closed');
    });
    page.emit('did-navigate');
    expect(watches.watchedKeys()).toEqual([]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('isWatched says whether any sender holds the key', () => {
    const page = sender();
    expect(watches.isWatched('k')).toBe(false);
    watches.watchFor(page, 'k', counted().start);
    expect(watches.isWatched('k')).toBe(true);
    watches.release(page, 'k');
    expect(watches.isWatched('k')).toBe(false);
  });

  it('watchedKeys lists each live key with its holders', () => {
    const one = sender();
    const two = sender();
    watches.watchFor(one, 'a', counted().start);
    watches.watchFor(two, 'a', counted().start);
    watches.watchFor(two, 'b', counted().start);
    expect(watches.watchedKeys()).toEqual([
      { key: 'a', senders: 2 },
      { key: 'b', senders: 1 },
    ]);
  });
});

describe('onPageEnd', () => {
  it('runs once for each end of a page: the next commit, a crash, destroyed', () => {
    const page = sender();
    let ends = 0;
    watches.onPageEnd(page, () => void ends++);
    for (const [end, count] of [
      ['did-navigate', 1],
      ['render-process-gone', 2],
      ['destroyed', 3],
    ] as const) {
      page.emit(end);
      expect(ends, end).toBe(count);
    }
  });
});
