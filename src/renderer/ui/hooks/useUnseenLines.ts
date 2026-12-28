import { useLayoutEffect, useState, type RefObject } from 'react';
import { observeSize } from './observeSize';

/** Lines out of sight, over and under what shows. */
interface Unseen {
  above: number;
  below: number;
}

/** The room a block keeps under its last line: that much out of sight hides no words. */
const BLOCK_PADDING_PX = 10;

const linesIn = (px: number, lineHeight: number) =>
  Math.max(0, Math.ceil((px - BLOCK_PADDING_PX) / lineHeight));

/** What of `content` is cut off by any of `scrollers`. */
function unseenIn(content: Element, scrollers: readonly Element[]): Unseen {
  const all = content.getBoundingClientRect();
  const cuts = scrollers.map((el) => el.getBoundingClientRect());
  const words = content.querySelector('pre') ?? content;
  const lineHeight = parseFloat(getComputedStyle(words).lineHeight);
  return {
    above: linesIn(Math.max(...cuts.map(({ top }) => top)) - all.top, lineHeight),
    below: linesIn(all.bottom - Math.min(...cuts.map(({ bottom }) => bottom)), lineHeight),
  };
}

/**
 * How many lines of what `area` holds, its one child, are scrolled out of sight,
 * by the area itself or by the `around` it is in, where that scrolls too.
 */
export function useUnseenLines(area: RefObject<HTMLElement | null>, around: string): Unseen {
  const [unseen, setUnseen] = useState<Unseen>({ above: 0, below: 0 });
  useLayoutEffect(() => {
    const own = area.current;
    const content = own?.firstElementChild;
    if (!own || !content) return undefined;
    const outer = own.closest<HTMLElement>(around) ?? own;
    const look = () => {
      const now = unseenIn(content, [own, outer]);
      setUnseen((was) => (was.above === now.above && was.below === now.below ? was : now));
    };
    const stops = [own, content, outer].map((el) => observeSize(el, look, { box: 'border' }));
    // Captured, as a scroll doesn't bubble: this hears the area's too.
    outer.addEventListener('scroll', look, { capture: true, passive: true });
    return () => {
      for (const stop of stops) stop();
      outer.removeEventListener('scroll', look, { capture: true });
    };
  }, [area, around]);
  return unseen;
}
