import * as React from 'react';
import { useOnResize } from './useMeasure';

/** Within this of its end, a scroller follows its content as it grows. */
const AT_END_PX = 40;

/**
 * A scroller read from its end: it follows what is added there until the
 * person scrolls up, and what is added above keeps the lines being read in
 * place. `start` is where its content begins; a smaller one says more came
 * above.
 */
export function useFollowEnd(start: number | undefined): {
  scroller: (el: HTMLDivElement | null) => void | (() => void);
  content: (el: HTMLDivElement | null) => void | (() => void);
  onScroll: () => void;
} {
  const scrolled = React.useRef<HTMLDivElement>(null);
  const atEnd = React.useRef(true);
  const top = React.useRef(0);
  const was = React.useRef({ start, height: 0 });
  const follow = () => {
    const el = scrolled.current;
    if (!el) return;
    if (atEnd.current) {
      el.scrollTop = el.scrollHeight;
      top.current = el.scrollTop;
    }
    was.current.height = el.scrollHeight;
  };
  const content = useOnResize<HTMLDivElement>(follow);
  // Something opening below it (a prompt's card) takes from its height.
  const scroller = useOnResize<HTMLDivElement>((_size, el) => {
    scrolled.current = el;
    // The browser's own scroll anchoring does nothing near the top, where more is
    // asked for; it would add to what the layout effect does elsewhere.
    el.style.setProperty('overflow-anchor', 'none');
    follow();
  });
  const onScroll = React.useCallback(() => {
    const el = scrolled.current;
    if (!el) return;
    const isNear = el.scrollHeight - el.scrollTop - el.clientHeight < AT_END_PX;
    // The event comes a frame after its scroll, when more may have been added
    // below: only a move up is the person leaving the end.
    atEnd.current = isNear || (atEnd.current && el.scrollTop >= top.current);
    top.current = el.scrollTop;
  }, []);
  React.useLayoutEffect(() => {
    const el = scrolled.current;
    const { start: before, height } = was.current;
    if (el && start !== undefined && before !== undefined && start < before) {
      el.scrollTop += el.scrollHeight - height;
      was.current.height = el.scrollHeight;
    }
    was.current.start = start;
  }, [start]);
  return { scroller, content, onScroll };
}
