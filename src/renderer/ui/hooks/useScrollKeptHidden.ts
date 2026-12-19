import { useCallback, useLayoutEffect, useRef, type RefCallback } from 'react';

/**
 * Keeps the scroll offsets of the scrollers inside an element through its
 * being `hidden` (a tree under a search's results). A `display: none`
 * element reads `scrollTop` 0, so whatever moves it meanwhile (the task
 * sidebar's column moving between panels, which keeps the offsets it can
 * read) loses them: the offsets are noted as the person scrolls, and put
 * back as it shows again.
 */
export function useScrollKeptHidden(hidden: boolean): RefCallback<HTMLElement> {
  const offsets = useRef(new Map<Element, number>());
  const root = useRef<HTMLElement | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    root.current = el;
    if (!el) return undefined;
    // `scroll` doesn't bubble: heard in the capture phase, from every scroller inside.
    const note = (e: Event) => {
      const target = e.target as Element;
      if (target !== el && target.clientHeight > 0) offsets.current.set(target, target.scrollTop);
    };
    el.addEventListener('scroll', note, true);
    return () => el.removeEventListener('scroll', note, true);
  }, []);
  useLayoutEffect(() => {
    if (hidden) return;
    for (const [target, top] of offsets.current) {
      if (!target.isConnected || !root.current?.contains(target)) offsets.current.delete(target);
      else if (target.scrollTop !== top) target.scrollTop = top;
    }
  }, [hidden]);
  return ref;
}
