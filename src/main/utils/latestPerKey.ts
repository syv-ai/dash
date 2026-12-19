/**
 * One live run per key (a search per folder): starting another under the key
 * ends the one before it with `end`. A run marks itself `done` as it settles,
 * so a later start leaves it be.
 */
export function latestPerKey<T>(end: (run: T) => void) {
  const live = new Map<string, T>();
  return {
    start(key: string, run: T): void {
      const before = live.get(key);
      if (before !== undefined && before !== run) end(before);
      live.set(key, run);
    },
    done(key: string, run: T): void {
      if (live.get(key) === run) live.delete(key);
    },
  };
}
