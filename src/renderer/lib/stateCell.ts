/**
 * What a state setter last set, kept as it passes it on to `apply`:
 * `current()` reads it back ahead of the render that shows it, for a caller
 * that makes two changes in one tick (an exit, then a jump). Made once per
 * component (`useState(() => stateCell(value, setValue))`), so its setter
 * and reader keep their identity.
 */
export function stateCell<T>(initial: T, apply: (next: T) => void) {
  let now = initial;
  return {
    set: (next: T): void => {
      now = next;
      apply(next);
    },
    current: (): T => now,
  };
}
