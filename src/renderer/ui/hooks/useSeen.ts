import * as React from 'react';

/** Whether the element has been on screen, once and then for good. The ref is a React 19 ref callback with a cleanup. */
export function useSeen<E extends Element = HTMLElement>(): [
  ref: (el: E | null) => void | (() => void),
  isSeen: boolean,
] {
  const [isSeen, setIsSeen] = React.useState(false);
  const ref = React.useCallback(
    (el: E | null) => {
      if (!el || isSeen) return undefined;
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setIsSeen(true);
      });
      observer.observe(el);
      return () => observer.disconnect();
    },
    [isSeen],
  );
  return [ref, isSeen];
}
