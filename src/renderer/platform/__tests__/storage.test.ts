import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryStorage,
  fanOutStorage,
  storage,
  type StorageKey,
  type StorageLike,
} from '../storage';

const count: StorageKey<number> = {
  name: 'count',
  decode: (raw) => {
    if (raw === null) return 0;
    const n = Number(raw);
    if (Number.isNaN(n)) throw new Error('not a number');
    return n;
  },
  encode: String,
};

function installLocalStorage(localStorage: StorageLike): void {
  (globalThis as unknown as { window: unknown }).window = { localStorage };
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
  vi.restoreAllMocks();
});

describe('storage', () => {
  it('reads and writes through the key, against the window in place at call time', () => {
    const first = createMemoryStorage();
    installLocalStorage(first);
    expect(storage.get(count)).toBe(0);
    storage.set(count, 3);
    expect(first.getItem('count')).toBe('3');
    expect(storage.get(count)).toBe(3);

    installLocalStorage(createMemoryStorage());
    expect(storage.get(count)).toBe(0);

    installLocalStorage(first);
    storage.remove(count);
    expect(first.getItem('count')).toBeNull();
  });

  it('storage.get returns decode(null) when localStorage throws', () => {
    installLocalStorage({
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
      removeItem: () => {},
    });
    expect(storage.get(count)).toBe(0);
  });

  it('a bad stored value decodes to the default', () => {
    const mem = createMemoryStorage();
    mem.setItem('count', 'seven');
    installLocalStorage(mem);
    expect(storage.get(count)).toBe(0);
  });

  it('set swallows a quota error and says so once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    installLocalStorage({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    });
    expect(() => storage.set(count, 1)).not.toThrow();
    expect(() => storage.set(count, 2)).not.toThrow();
    expect(() => storage.remove(count)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('works without a window, in memory', () => {
    storage.set(count, 9);
    expect(storage.get(count)).toBe(9);
    storage.remove(count);
  });

  it('storage.zustand is the same safe store, by raw name', () => {
    const mem = createMemoryStorage();
    installLocalStorage(mem);
    storage.zustand.setItem('blob', '{"a":1}');
    expect(mem.getItem('blob')).toBe('{"a":1}');
    expect(storage.zustand.getItem('blob')).toBe('{"a":1}');
    storage.zustand.removeItem('blob');
    expect(storage.zustand.getItem('blob')).toBeNull();
  });
});

describe('fanOutStorage', () => {
  interface State {
    name: string;
    tags: Set<string>;
    note: string | undefined;
  }
  const fields = [
    { field: 'name', key: 'legacyName', codec: { decode: (r) => r ?? 'anon', encode: String } },
    {
      field: 'tags',
      key: 'tags',
      codec: {
        decode: (r) => new Set<string>(r ? (JSON.parse(r) as string[]) : []),
        encode: (v: Set<string>) => JSON.stringify([...v]),
      },
    },
    { field: 'note', key: 'note', codec: { decode: (r) => r ?? undefined, encode: String } },
  ] satisfies Parameters<typeof fanOutStorage<State>>[0];

  it('keeps each field under its own name, and a Set survives the round trip', () => {
    const mem = createMemoryStorage();
    const persist = fanOutStorage<State>(fields, mem);
    persist.setItem('ignored', {
      state: { name: 'ada', tags: new Set(['a', 'b']), note: undefined },
      version: 0,
    });
    expect(mem.getItem('legacyName')).toBe('ada');
    expect(mem.getItem('tags')).toBe('["a","b"]');
    expect(mem.getItem('note')).toBeNull();
    expect(persist.getItem('ignored')).toEqual({
      state: { name: 'ada', tags: new Set(['a', 'b']), note: undefined },
      version: 0,
    });
  });

  it('absent names decode to their defaults; removeItem clears every name', () => {
    const mem = createMemoryStorage();
    const persist = fanOutStorage<State>(fields, mem);
    expect(persist.getItem('ignored')).toMatchObject({ state: { name: 'anon', tags: new Set() } });
    mem.setItem('legacyName', 'ada');
    persist.removeItem('ignored');
    expect(mem.getItem('legacyName')).toBeNull();
  });

  it('defaults to the window store, looked up when used', () => {
    const persist = fanOutStorage<State>(fields);
    const mem = createMemoryStorage();
    mem.setItem('legacyName', 'grace');
    installLocalStorage(mem);
    expect(persist.getItem('ignored')).toMatchObject({ state: { name: 'grace' } });
  });
});
