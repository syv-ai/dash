import * as React from 'react';
import { cn, EASE, MOTION_MS, reducedMotion } from '@renderer/lib';
import { useOnResize } from '@renderer/ui/hooks';

/** What a `Fade` and the place it is in tell each other. */
interface Place {
  /** False until the place has opened: what it opens with is simply there. */
  isOpen: boolean;
  /** Something came or went in this frame. */
  isSwapped: boolean;
}

const PlaceContext = React.createContext<React.RefObject<Place>>({
  current: { isOpen: true, isSwapped: false },
});

/**
 * A place whose content comes, goes or changes size: its height eases to the
 * content's, which stands at its bottom, so what is under it never moves and
 * what is over it gives way calmly. The content is laid out once, at its own
 * height, and never slides. What comes or goes is cut off at the height as it
 * eases; what only grows (a box being typed in) shows whole from the start.
 */
export function EasedHeight({ children }: { children: React.ReactNode }) {
  const easing = React.useRef<Animation>(undefined);
  const last = React.useRef<number>(undefined);
  const place = React.useRef<Place>({ isOpen: false, isSwapped: false });
  React.useEffect(() => {
    const at = place.current;
    at.isOpen = true;
    return () => {
      at.isOpen = false;
    };
  }, []);
  const content = useOnResize<HTMLDivElement>(
    ({ width, height }, { parentElement: el }) => {
      if (!el) return;
      // Hidden with its pane: it is there at once when that shows again.
      if (width === 0) {
        last.current = undefined;
        return;
      }
      const isEasing = easing.current?.playState === 'running';
      const from = isEasing ? el.offsetHeight : last.current;
      last.current = height;
      // Set, not left to the content: laid out at a new height for a moment, however short, what
      // scrolls over it would be moved by the browser, and stay so.
      el.style.height = `${height}px`;
      if (from === undefined || from === height || reducedMotion()) return;
      const isCut =
        place.current.isSwapped || (isEasing && getComputedStyle(el).overflowY === 'clip');
      easing.current?.cancel();
      const overflow = isCut ? 'clip' : 'visible';
      easing.current = el.animate(
        [
          { height: `${from}px`, overflow },
          { height: `${height}px`, overflow },
        ],
        { duration: MOTION_MS.calm, easing: EASE.settle },
      );
    },
    { box: 'border' },
  );
  return (
    <PlaceContext value={place}>
      <div className="flex shrink-0 flex-col justify-end">
        <div ref={content} className="relative flex shrink-0 flex-col">
          {children}
        </div>
      </div>
    </PlaceContext>
  );
}

/** Holds until the frame that shows the change has measured it, which is after its callbacks. */
function swap(at: Place) {
  at.isSwapped = true;
  requestAnimationFrame(() => setTimeout(() => (at.isSwapped = false)));
}

/** What names an element, to a script or a screen reader: a still has none of it. Its `data-*` stay, which styles hang on. */
const NAMES = ['id', 'role', 'aria-label'];

/** A picture of `el` as it stands, with nothing in it to press, focus or name. */
function stillOf(el: HTMLElement): HTMLElement {
  const still = el.cloneNode(true) as HTMLElement;
  for (const part of [still, ...still.querySelectorAll('*')]) {
    for (const name of NAMES) part.removeAttribute(name);
  }
  still.inert = true;
  still.setAttribute('aria-hidden', 'true');
  return still;
}

/**
 * Something that comes and goes: it fades in as it mounts, and a still of it
 * fades out where it stood as it unmounts, while what takes its place fades in.
 * Give it a new `key` for each thing it is. The still is no React's: the thing
 * itself is gone at once, its keys and focus with it.
 */
export function Fade({ className, ...props }: React.ComponentProps<'div'>) {
  const ref = React.useRef<HTMLDivElement>(null);
  const place = React.useContext(PlaceContext);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const at = place.current;
    swap(at);
    if (at.isOpen && !reducedMotion()) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: MOTION_MS.calm,
        easing: EASE.settle,
      });
    }
    return () => {
      const host = el.offsetParent;
      if (!host || reducedMotion()) return;
      swap(at);
      const still = stillOf(el);
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = el;
      // From the bottom, which is what holds still as the place eases.
      const bottom = host.clientHeight - offsetTop - offsetHeight;
      const opacity = getComputedStyle(el).opacity;
      queueMicrotask(() => {
        // Still there where React only ran the effect twice, as it does in development.
        if (el.isConnected || !host.isConnected) return;
        still.style.cssText = `position:absolute;pointer-events:none;margin:0;left:${offsetLeft}px;bottom:${bottom}px;width:${offsetWidth}px;height:${offsetHeight}px`;
        host.append(still);
        void still
          .animate([{ opacity }, { opacity: 0 }], {
            duration: MOTION_MS.calm,
            easing: EASE.calm,
            fill: 'forwards',
          })
          .finished.finally(() => still.remove());
      });
    };
  }, [place]);
  return <div ref={ref} className={cn('flex flex-col', className)} {...props} />;
}
