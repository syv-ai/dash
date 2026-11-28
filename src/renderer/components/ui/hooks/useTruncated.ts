import * as React from 'react';
import { useOnResize } from './useMeasure';

/** Whether a box's text overflows it, as `truncate` cuts it. */
export const overflows = (el: Pick<Element, 'scrollWidth' | 'clientWidth'>): boolean =>
  el.scrollWidth > el.clientWidth;

/**
 * Whether the ref's text is cut off (it overflows its box), kept up as the
 * box resizes and as `text` changes. For a tooltip that shows the line in
 * full only when it doesn't fit.
 */
export function useTruncated<E extends HTMLElement>(
  text: string,
): [ref: (el: E | null) => void | (() => void), cut: boolean] {
  const [cut, setCut] = React.useState(false);
  const ref = useOnResize<E>((_, el) => setCut(overflows(el)), { remeasureOn: text });
  return [ref, cut];
}
