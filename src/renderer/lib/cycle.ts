/**
 * The item `step` places from `current` in `order`, wrapping at either end;
 * from an item not in it, the first (forward) or the last (back). Undefined
 * on an empty order.
 */
export function cycleStep<T>(order: readonly T[], current: T | null, step: 1 | -1): T | undefined {
  if (order.length === 0) return undefined;
  const at = current === null ? -1 : order.indexOf(current);
  if (at < 0) return step === 1 ? order[0] : order.at(-1);
  return order[(at + step + order.length) % order.length];
}
