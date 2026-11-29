import type { Page } from '../../binding/trackedZones';

/** A page that only records: elements are sized, and the window's pointer
 *  moves, when a test says. */
export function fakePage() {
  const observers = new Map<object, (px: number) => void>();
  const pointer = new Map<string, Set<(e: MouseEvent) => void>>();
  const page: Page = {
    observe(el, onHeight) {
      observers.set(el, onHeight);
      return () => void observers.delete(el);
    },
    spacer: () => ({}) as HTMLElement,
    onPointer(event, listener) {
      const set = pointer.get(event) ?? new Set();
      pointer.set(event, set);
      set.add(listener);
      return () => void set.delete(listener);
    },
  };
  return {
    page,
    /** The elements being measured now. */
    observers,
    resize: (el: object, px: number) => observers.get(el)?.(px),
    /** The window's pointer moved or let go. */
    point: (event: 'mousemove' | 'mouseup', at: Partial<MouseEvent> = {}) => {
      for (const listener of [...(pointer.get(event) ?? [])]) listener(at as MouseEvent);
    },
    /** Listeners still on the window. */
    pointerListeners: () => [...pointer.values()].reduce((n, set) => n + set.size, 0),
  };
}

export type FakePage = ReturnType<typeof fakePage>;
