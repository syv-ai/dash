import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/**
 * Keeps the keyboard in `area` when what had the focus goes from it as
 * `content` changes: the browser drops the focus on the page then, telling
 * nobody. `refocus` says what takes it. The area spreads what this returns.
 */
export function useKeptFocus<T extends HTMLElement>(
  area: RefObject<T | null>,
  content: unknown,
  refocus: (area: T) => void,
) {
  const isIn = useRef(false);
  useLayoutEffect(() => {
    if (isIn.current && area.current && document.activeElement === document.body) {
      refocus(area.current);
    }
    // Only a change of the content can take it away; `refocus` may be new at each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);
  return {
    onFocus: () => {
      isIn.current = true;
    },
    onBlur: (e: FocusEvent) => {
      if (e.relatedTarget && !area.current?.contains(e.relatedTarget)) isIn.current = false;
    },
  };
}
