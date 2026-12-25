/**
 * A function that runs `work` on each item, `limit` at once over all its calls.
 * `work` may call it in turn, for a tree: what finds no room runs in its
 * caller's own, so no level waits for another. Goes on past a failure, and
 * throws the first once all have settled.
 */
export function sideBySide(
  limit: number,
): <T>(items: Iterable<T>, work: (item: T) => Promise<void>) => Promise<void> {
  let spare = limit;
  return async (items, work) => {
    const failures: unknown[] = [];
    const underWay = new Set<Promise<void>>();
    for (const item of items) {
      const done = work(item).catch((err: unknown) => void failures.push(err));
      if (spare === 0) {
        await done;
        continue;
      }
      spare--;
      underWay.add(done);
      void done.then(() => {
        spare++;
        underWay.delete(done);
      });
    }
    await Promise.all(underWay);
    if (failures.length > 0) throw failures[0];
  };
}
