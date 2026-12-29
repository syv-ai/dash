/**
 * The renderer's one door to `localStorage`. Nothing here throws: a blocked or
 * full store reads as "nothing stored" and drops the write, said once.
 * `localStorage` is looked up at call time, so importing a module that uses
 * this reads nothing, and a test's `window.localStorage` is honoured.
 */
import { caught } from '@shared/caught';
import type { PersistStorage, StorageValue } from 'zustand/middleware';

/** The part of Web Storage this module needs. */
export interface StorageLike {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

/** One stored value: its name and how it reads and writes. `decode(null)` is the default. */
export interface StorageKey<T> {
  name: string;
  decode(raw: string | null): T;
  encode(value: T): string;
}

/** An in-memory `StorageLike`: what a run without a window gets, and what tests seed. */
export function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (name) => map.get(name) ?? null,
    setItem: (name, value) => void map.set(name, value),
    removeItem: (name) => void map.delete(name),
  };
}

const memory = createMemoryStorage();
function backing(): StorageLike {
  return typeof window !== 'undefined' && window.localStorage ? window.localStorage : memory;
}

let warned = false;
function dropped(what: string, error: unknown): void {
  if (warned) return;
  warned = true;
  caught('storage.write', error, `could not ${what}; carrying on without it`);
}

/** `localStorage` by raw name, never throwing: for an adapter that takes Web Storage. */
const raw: StorageLike = {
  getItem(name) {
    try {
      return backing().getItem(name);
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    try {
      backing().setItem(name, value);
    } catch (error) {
      dropped(`store ${name}`, error);
    }
  },
  removeItem(name) {
    try {
      backing().removeItem(name);
    } catch (error) {
      dropped(`remove ${name}`, error);
    }
  },
};

export const storage = {
  /** The stored value, or `decode(null)` when there is none, it does not decode, or storage is blocked. */
  get<T>(key: StorageKey<T>): T {
    try {
      return key.decode(raw.getItem(key.name));
    } catch {
      return key.decode(null);
    }
  },
  /** Quota and access errors are swallowed and reported once. */
  set<T>(key: StorageKey<T>, value: T): void {
    raw.setItem(key.name, key.encode(value));
  },
  remove(key: StorageKey<unknown>): void {
    raw.removeItem(key.name);
  },
  /** What is stored under a raw name, null for nothing. Throws where storage can't be read: for a caller to whom that isn't nothing. */
  readStored: (name: string): string | null => backing().getItem(name),
  /** By raw name, for a library that takes Web Storage: zustand's `persist`
   *  (`createJSONStorage(() => storage.byName)`), react-resizable-panels'
   *  `useDefaultLayout`. */
  byName: raw,
};

/** One field of a fanned-out state: the storage name it lives under and its codec. */
export interface FanOutField<S> {
  field: keyof S;
  key: string;
  codec: { decode(raw: string | null): unknown; encode(value: never): string };
}

/**
 * A zustand `PersistStorage` that keeps each field under its own storage name,
 * through its codec, not one JSON blob: Set and Map fields survive. The persist
 * `name` is ignored.
 */
export function fanOutStorage<S>(
  fields: readonly FanOutField<S>[],
  backing: StorageLike = raw,
): PersistStorage<S> {
  return {
    getItem(): StorageValue<S> {
      const state: Partial<Record<keyof S, unknown>> = {};
      for (const { field, key, codec } of fields) state[field] = codec.decode(backing.getItem(key));
      return { state: state as S, version: 0 };
    },
    setItem(_name, value): void {
      // persist hands over the whole state on every change: write only the
      // names whose encoded form changed, so one toggle is one write.
      for (const { field, key, codec } of fields) {
        const next = (value.state as Partial<S>)[field];
        const current = backing.getItem(key);
        if (next === undefined) {
          // Unset: remove what was stored (a setting back on its default).
          if (current !== null) backing.removeItem(key);
          continue;
        }
        const encoded = codec.encode(next as never);
        if (current !== encoded) backing.setItem(key, encoded);
      }
    },
    removeItem(): void {
      for (const { key } of fields) backing.removeItem(key);
    },
  };
}
