import { caught } from '@shared/caught';
import type { StorageKey } from '@renderer/platform';

/** A stored JSON record of what a toast source has seen; `{}` when absent or corrupt. */
export function seenKey<T extends object>(name: string): StorageKey<T> {
  return {
    name,
    decode: (raw) => {
      try {
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        return (parsed && typeof parsed === 'object' ? parsed : {}) as T;
      } catch (err) {
        caught('seenStore.decode', err);
        return {} as T;
      }
    },
    encode: (value) => JSON.stringify(value),
  };
}
