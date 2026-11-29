/**
 * What a state setter last set: `current()` reads it back ahead of the render
 * that shows it, for two changes in one tick (an exit, then a jump). Made once
 * per component (`useState(() => stateCell(value, setValue))`).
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
