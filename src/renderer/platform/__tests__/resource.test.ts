import { describe, expect, it, vi } from 'vitest';
import { isAbortError } from '../flight';
import {
  createResource,
  IDLE,
  IDLE_SHOWN,
  shown,
  type Loaded,
  type ResourceOptions,
} from '../resource';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
}

/** A resource whose every fetch is held until the test settles it. */
function held<T extends Loaded = string>(over: Partial<ResourceOptions<string, T>> = {}) {
  const calls: Array<Deferred<T> & { key: string }> = [];
  const resource = createResource<string, T>({
    name: 'test',
    key: (key) => key,
    fetch: (key, signal) => {
      let resolve!: (value: T) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      calls.push({ key, promise, resolve, reject, signal });
      return promise;
    },
    ...over,
  });
  return { resource, calls };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createResource', () => {
  it('ensure fetches once for concurrent callers', async () => {
    const { resource, calls } = held();
    const a = resource.ensure('k');
    const b = resource.ensure('k');
    expect(calls).toHaveLength(1);
    calls[0]!.resolve('v');
    expect(await a).toBe('v');
    expect(await b).toBe('v');
    // Fresh now: no further fetch.
    expect(await resource.ensure('k')).toBe('v');
    expect(calls).toHaveLength(1);
  });

  it('refresh supersedes: the older response is dropped even if it lands last', async () => {
    const { resource, calls } = held();
    const older = resource.refresh('k');
    const newer = resource.refresh('k');
    calls[1]!.resolve('new');
    await newer;
    calls[0]!.resolve('old');
    await expect(older).rejects.toSatisfy(isAbortError);
    expect(resource.get('k').data).toBe('new');
  });

  it("get(newKey) never returns another key's data", async () => {
    const { resource, calls } = held();
    const a = resource.ensure('a');
    calls[0]!.resolve('for a');
    await a;
    expect(resource.get('b')).toBe(IDLE);
    void resource.ensure('b');
    expect(resource.get('b')).toMatchObject({ data: undefined, status: 'loading' });
  });

  it('a failed fetch keeps the old data, stale, status error', async () => {
    const { resource, calls } = held();
    const first = resource.ensure('k');
    calls[0]!.resolve('v');
    await first;
    const failure = new Error('offline');
    const second = resource.refresh('k');
    calls[1]!.reject(failure);
    await expect(second).rejects.toBe(failure);
    expect(resource.get('k')).toMatchObject({
      data: 'v',
      error: failure,
      status: 'error',
      stale: true,
    });
    // The next success clears the error.
    const third = resource.ensure('k');
    calls[2]!.resolve('w');
    await third;
    expect(resource.get('k')).toMatchObject({ data: 'w', error: undefined, status: 'ready' });
  });

  it('a first fetch that fails has no data and is not stale', async () => {
    const { resource, calls } = held();
    const first = resource.ensure('k');
    calls[0]!.reject(new Error('no'));
    await expect(first).rejects.toThrow('no');
    expect(resource.get('k')).toMatchObject({ data: undefined, status: 'error', stale: false });
  });

  it('invalidate refetches only keys with subscribers', async () => {
    const { resource, calls } = held();
    resource.set('watched', 'a');
    resource.set('unwatched', 'b');
    resource.subscribe('watched', () => {});
    expect(calls).toHaveLength(0);

    resource.invalidate();
    expect(calls.map((c) => c.key)).toEqual(['watched']);
    expect(resource.get('watched')).toMatchObject({ data: 'a', stale: true, status: 'ready' });
    expect(resource.get('unwatched')).toMatchObject({ data: 'b', stale: true });
    // The unwatched key fetches when it is next asked for.
    void resource.ensure('unwatched');
    expect(calls.map((c) => c.key)).toEqual(['watched', 'unwatched']);
  });

  it('invalidate takes one key or a predicate', () => {
    const { resource } = held();
    for (const key of ['a/1', 'a/2', 'b/1']) resource.set(key, key);
    resource.invalidate('b/1');
    expect(['a/1', 'a/2', 'b/1'].map((k) => resource.get(k).stale)).toEqual([false, false, true]);
    resource.invalidate((key) => key.startsWith('a/'));
    expect(['a/1', 'a/2', 'b/1'].map((k) => resource.get(k).stale)).toEqual([true, true, true]);
  });

  it('invalidate supersedes the fetch in flight: a response from before the change is dropped', async () => {
    const { resource, calls } = held();
    resource.subscribe('k', () => {});
    resource.invalidate('k');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.signal.aborted).toBe(true);
    calls[1]!.resolve('after');
    calls[0]!.resolve('before');
    await settled();
    expect(resource.get('k').data).toBe('after');
  });

  it('set supersedes a fetch in flight', async () => {
    const { resource, calls } = held();
    expect(resource.fetching('k')).toBe(false);
    const fetching = resource.ensure('k');
    expect(resource.fetching('k')).toBe(true);
    resource.set('k', 'pushed');
    expect(resource.fetching('k')).toBe(false);
    calls[0]!.resolve('fetched');
    await expect(fetching).rejects.toSatisfy(isAbortError);
    expect(resource.get('k')).toMatchObject({ data: 'pushed', status: 'ready', stale: false });
  });

  it('equal data keeps its identity (no notify)', async () => {
    const { resource, calls } = held<{ files: string[] }>();
    const listener = vi.fn();
    resource.set('k', { files: ['a'] });
    const before = resource.get('k');
    resource.subscribe('k', listener);

    const again = resource.refresh('k');
    calls[0]!.resolve({ files: ['a'] });
    await again;
    expect(resource.get('k')).toBe(before);
    expect(listener).not.toHaveBeenCalled();

    const changed = resource.refresh('k');
    calls[1]!.resolve({ files: ['a', 'b'] });
    await changed;
    expect(resource.get('k').data).toEqual({ files: ['a', 'b'] });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a custom equal decides what counts as the same data', async () => {
    const { resource, calls } = held<{ id: number; at: number }>({
      equal: (a, b) => a.id === b.id,
    });
    resource.set('k', { id: 1, at: 1 });
    const again = resource.refresh('k');
    calls[0]!.resolve({ id: 1, at: 2 });
    await again;
    expect(resource.get('k').data).toEqual({ id: 1, at: 1 });
  });

  it('the signal aborts when superseded', () => {
    const { resource, calls } = held();
    void resource.refresh('k');
    expect(calls[0]!.signal.aborted).toBe(false);
    void resource.refresh('k');
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(calls[1]!.signal.aborted).toBe(false);
    resource.clear('k');
    expect(calls[1]!.signal.aborted).toBe(true);
  });

  it('keep drops the least recently used unsubscribed key', () => {
    const { resource } = held({ keep: 2 });
    resource.set('a', 'a');
    resource.set('b', 'b');
    resource.subscribe('held', () => {});
    void resource.ensure('a'); // a is now more recently used than b
    resource.set('c', 'c');
    expect(resource.get('b')).toBe(IDLE);
    expect(resource.get('a').data).toBe('a');
    expect(resource.get('c').data).toBe('c');
    expect(resource.get('held').status).toBe('loading');
  });

  it('subscribe triggers ensure; get() is referentially stable between changes', async () => {
    const { resource, calls } = held();
    const listener = vi.fn();
    const unsubscribe = resource.subscribe('k', listener);
    expect(calls).toHaveLength(1);
    const loading = resource.get('k');
    expect(loading.status).toBe('loading');
    expect(resource.get('k')).toBe(loading);
    expect(listener).toHaveBeenCalledTimes(1);

    calls[0]!.resolve('v');
    await settled();
    const ready = resource.get('k');
    expect(ready).toMatchObject({ data: 'v', status: 'ready' });
    expect(resource.get('k')).toBe(ready);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    resource.set('k', 'w');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('get() of an unknown key is the frozen idle object, and useResource shows one frozen object for it and for a null key', () => {
    const { resource, calls } = held();
    expect(resource.get('never')).toBe(IDLE);
    expect(Object.isFrozen(IDLE)).toBe(true);
    expect(IDLE).toEqual({ data: undefined, error: undefined, status: 'idle', stale: false });
    // What the hook returns for a key never fetched is what it returns for null.
    expect(shown(resource.get('never'), 'never')).toBe(IDLE_SHOWN);
    expect(Object.isFrozen(IDLE_SHOWN)).toBe(true);
    expect(IDLE_SHOWN).toEqual({ ...IDLE, placeholder: false });
    expect(calls).toHaveLength(0);
  });

  it('null is data: a null result is ready, and its refetch is silent', async () => {
    // `undefined` is not: the type refuses a T that allows it, since no data is how "never loaded" reads.
    // @ts-expect-error T may not include undefined
    createResource<string, string | undefined>({
      name: 't',
      key: (k) => k,
      fetch: async () => 'v',
    });

    const { resource, calls } = held<string | null>();
    const listener = vi.fn();
    resource.subscribe('k', listener);
    calls[0]!.resolve(null);
    await settled();
    expect(resource.get('k')).toMatchObject({ data: null, status: 'ready' });
    const ready = resource.get('k');
    void resource.refresh('k');
    expect(resource.get('k')).toBe(ready);
  });

  it('subscriberFor evicts nothing: rendering more rows than keep does not drop cached data', () => {
    const { resource, calls } = held({ keep: 2 });
    resource.set('a', 'A');
    // The render of a list: a, then three rows never seen.
    for (const key of ['a', 'b', 'c', 'd']) resource.subscriberFor(key);
    expect(resource.get('a').data).toBe('A');
    // The commit: a subscribes, and has its data without a fetch.
    resource.subscribe('a', () => {});
    expect(resource.get('a').data).toBe('A');
    expect(calls.map((c) => c.key)).not.toContain('a');
    // The rows that never subscribed go at the next fetch.
    void resource.ensure('e');
    expect(resource.get('b')).toBe(IDLE);
  });

  it('with keep: 0, a key let go and taken again at once keeps its entry and its fetch', async () => {
    const { resource, calls } = held({ keep: 0 });
    // What useSyncExternalStore does: subscribe through subscriberFor, and in
    // StrictMode let go and subscribe again in the same commit.
    const subscribe = resource.subscriberFor('k');
    let off = subscribe(() => {});
    off();
    off = resource.subscriberFor('k')(() => {});
    expect(calls).toHaveLength(1);
    expect(calls[0]!.signal.aborted).toBe(false);
    calls[0]!.resolve('v');
    await settled();
    // The render after the data lands finds the same subscribe: React
    // subscribes nothing again.
    expect(resource.subscriberFor('k')).toBe(subscribe);
    expect(resource.get('k').data).toBe('v');
    // Let go for good, it goes once the release has settled.
    off();
    expect(resource.get('k').data).toBe('v');
    await settled();
    expect(resource.get('k')).toBe(IDLE);
  });

  it('an ensure started by subscribe swallows AbortError and failures', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { resource, calls } = held();
      resource.subscribe('superseded', () => {});
      resource.set('superseded', 'pushed');
      calls[0]!.resolve('late');
      resource.subscribe('failing', () => {});
      calls[1]!.reject(new Error('offline'));
      void resource.refresh('fire and forget');
      calls[2]!.reject(new Error('offline'));
      await settled();
      expect(unhandled).not.toHaveBeenCalled();
      expect(resource.get('failing').status).toBe('error');
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('subscriberFor(key) returns the same function for the same key', () => {
    const resource = createResource<{ cwd: string }, string>({
      name: 'test',
      key: (key) => key.cwd,
      fetch: () => new Promise(() => {}),
    });
    const first = resource.subscriberFor({ cwd: '/a' });
    expect(resource.subscriberFor({ cwd: '/a' })).toBe(first);
    expect(resource.subscriberFor({ cwd: '/b' })).not.toBe(first);

    const listener = vi.fn();
    const unsubscribe = first(listener);
    expect(resource.get({ cwd: '/a' }).status).toBe('loading');
    resource.set({ cwd: '/a' }, 'v');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("keepPrevious returns the previous key's data with placeholder: true until the new key has data", async () => {
    const { resource, calls } = held();
    resource.set('a', 'for a');
    const previous = { id: 'a', data: resource.get('a').data! };

    void resource.ensure('b');
    const loading = shown(resource.get('b'), 'b', previous);
    expect(loading).toMatchObject({ data: 'for a', placeholder: true, status: 'loading' });
    // The resource itself still says b has nothing.
    expect(resource.get('b').data).toBeUndefined();

    calls[0]!.resolve('for b');
    await settled();
    expect(shown(resource.get('b'), 'b', previous)).toEqual({
      data: 'for b',
      error: undefined,
      status: 'ready',
      stale: false,
      placeholder: false,
    });
    // Without keepPrevious: the state as it is.
    expect(shown(resource.get('a'), 'a')).toEqual({ ...resource.get('a'), placeholder: false });
  });

  it("keepPrevious drops the previous key's data once the new key's read fails", async () => {
    const { resource, calls } = held();
    resource.set('a', 'for a');
    const previous = { id: 'a', data: resource.get('a').data! };

    void resource.ensure('b').catch(() => {});
    calls[0]!.reject(new Error('offline'));
    await settled();
    expect(shown(resource.get('b'), 'b', previous)).toMatchObject({
      data: undefined,
      placeholder: false,
      status: 'error',
    });
  });

  it("keepPrevious never brings back the same key's own data after a clear", async () => {
    const { resource, calls } = held();
    resource.subscribe('k', () => {});
    calls[0]!.resolve('old');
    await settled();
    const previous = { id: 'k', data: resource.get('k').data! };

    resource.clear('k');
    expect(shown(resource.get('k'), 'k', previous)).toMatchObject({
      data: undefined,
      placeholder: false,
      status: 'loading',
    });
    // Nor when the reload after the clear fails.
    calls[1]!.reject(new Error('offline'));
    await settled();
    expect(shown(resource.get('k'), 'k', previous)).toMatchObject({
      data: undefined,
      placeholder: false,
      status: 'error',
    });
  });

  it('ensure refetches once staleMs has passed', async () => {
    vi.useFakeTimers();
    try {
      const { resource, calls } = held({ staleMs: 1000 });
      resource.set('k', 'v');
      vi.advanceTimersByTime(999);
      await resource.ensure('k');
      expect(calls).toHaveLength(0);
      vi.advanceTimersByTime(1);
      void resource.ensure('k');
      expect(calls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refresh via another fetch is ordered by when it began', async () => {
    const { resource, calls } = held<string[]>();
    resource.set('k', ['page 1']);
    // A batch reply that began before the key's own fetch, and lands after it.
    let releaseBatch!: (value: string[]) => void;
    const batch = resource.refresh('k', () => new Promise((resolve) => (releaseBatch = resolve)));
    const own = resource.refresh('k');
    calls[0]!.resolve(['newer']);
    await own;
    releaseBatch(['older']);
    await expect(batch).rejects.toSatisfy(isAbortError);
    expect(resource.get('k').data).toEqual(['newer']);

    // A load-more extends the data it read, and lands when nothing superseded it.
    const more = resource.refresh('k', async () => [...resource.get('k').data!, 'page 2']);
    expect(await more).toEqual(['newer', 'page 2']);
  });

  it("a poll's refresh drops a load-more in flight; an ensure joins it", async () => {
    const { resource, calls } = held<string[]>();
    resource.set('k', ['page 1']);
    let releaseMore!: (value: string[]) => void;
    const more = () => new Promise<string[]>((resolve) => (releaseMore = resolve));

    const dropped = resource.refresh('k', more);
    const poll = resource.refresh('k');
    releaseMore(['page 1', 'page 2']);
    await expect(dropped).rejects.toSatisfy(isAbortError);
    calls[0]!.resolve(['page 1']);
    expect(await poll).toEqual(['page 1']);

    // An ensure made while a load-more is in flight joins it: no fetch of its own.
    resource.invalidate('k');
    const again = resource.refresh('k', more);
    const joined = resource.ensure('k');
    expect(calls).toHaveLength(1);
    releaseMore(['page 1', 'page 2']);
    expect(await joined).toEqual(['page 1', 'page 2']);
    expect(await again).toEqual(['page 1', 'page 2']);
  });

  it('clear forgets the data; a subscribed key loads again from nothing', async () => {
    const { resource, calls } = held();
    resource.set('gone', 'a');
    resource.set('watched', 'b');
    const listener = vi.fn();
    resource.subscribe('watched', listener);

    resource.clear();
    expect(resource.get('gone')).toBe(IDLE);
    expect(resource.get('watched')).toMatchObject({ data: undefined, status: 'loading' });
    expect(listener).toHaveBeenCalledTimes(1);
    calls[0]!.resolve('c');
    await settled();
    expect(resource.get('watched').data).toBe('c');
  });

  it('watch hears every key change with the state before it, and holds no key', async () => {
    const { resource, calls } = held();
    const heard: Array<[string, unknown, unknown]> = [];
    const stop = resource.watch((key, state, before) => heard.push([key, state.data, before.data]));
    // Watching fetches nothing.
    expect(calls).toHaveLength(0);
    resource.set('a', '1');
    void resource.refresh('b');
    calls[0]!.resolve('2');
    await settled();
    resource.set('a', '3');
    // A refetch that finds the same says nothing.
    resource.set('a', '3');
    expect(heard).toEqual([
      ['a', '1', undefined],
      ['b', undefined, undefined],
      ['b', '2', undefined],
      ['a', '3', '1'],
    ]);
    stop();
    resource.set('a', '4');
    expect(heard).toHaveLength(4);
  });

  it('keys names the keys it holds, by match; subscribed says which have a subscriber', async () => {
    const { resource } = held();
    resource.set('a', '1');
    resource.set('b', '2');
    const stop = resource.subscribe('c', () => {});
    expect(resource.keys()).toEqual(['a', 'b', 'c']);
    expect(resource.keys((key) => key !== 'b')).toEqual(['a', 'c']);
    expect(resource.subscribed('c')).toBe(true);
    expect(resource.subscribed('a')).toBe(false);
    expect(resource.subscribed('unknown')).toBe(false);
    stop();
    await settled();
    expect(resource.subscribed('c')).toBe(false);
    resource.clear('a');
    expect(resource.keys()).toEqual(['b', 'c']);
  });
});
