import * as React from 'react';
import { observeSize, type Size } from './observeSize';
import { useLatest } from './useLatest';

export type { Size } from './observeSize';

interface MeasureOptions {
  box?: 'content' | 'border';
  /** Observe nothing while true. */
  disabled?: boolean;
  /** Measure again when this changes, though the size may not: the text in
   *  a box whose size it doesn't move (a truncated line, a clamped one). */
  remeasureOn?: unknown;
}

/**
 * What `useOnResize`'s ref does with an element: observes it, calling
 * `onResize` with its size now and as it changes, and returns the
 * unsubscribe; nothing for no element or while `disabled`. React detaches
 * and re-attaches the ref when its callback changes (a new `remeasureOn`),
 * which measures again, the size moved or not.
 */
export function attachResize<E extends Element>(
  el: E | null,
  onResize: (size: Size, el: E) => void,
  { box = 'content', disabled = false }: Pick<MeasureOptions, 'box' | 'disabled'> = {},
): (() => void) | undefined {
  if (!el || disabled) return undefined;
  return observeSize(el, (size) => onResize(size, el), { box });
}

/** The next size, or the one kept when it is the same (no re-render). */
export const keepSame = (was: Size | null, next: Size): Size =>
  was && was.width === next.width && was.height === next.height ? was : next;

/**
 * Calls `onResize` with the element's size as it changes (whole pixels), and
 * once as the element mounts; no re-render of its own. `onResize` is always
 * the latest closure. The ref is a React 19 ref callback with a cleanup, so
 * there is no effect, and the first call lands before the first paint.
 */
export function useOnResize<E extends Element = HTMLElement>(
  onResize: (size: Size, el: E) => void,
  { box = 'content', disabled = false, remeasureOn }: MeasureOptions = {},
): (el: E | null) => void | (() => void) {
  const latest = useLatest(onResize);
  return React.useCallback(
    (el: E | null) => attachResize(el, (size, at) => latest.current(size, at), { box, disabled }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `remeasureOn` is read by React, not the callback: a new one is a new ref, which React re-attaches, and that measures at once
    [box, disabled, latest, remeasureOn],
  );
}

/**
 * The element's size, re-rendering when its whole-pixel size changes; null
 * until it mounts. The ref is a ref callback (see `useOnResize`).
 */
export function useMeasure<E extends Element = HTMLElement>(
  opts?: MeasureOptions,
): [ref: (el: E | null) => void | (() => void), size: Size | null] {
  const [size, setSize] = React.useState<Size | null>(null);
  const ref = useOnResize<E>((next) => setSize((was) => keepSame(was, next)), opts);
  return [ref, size];
}
