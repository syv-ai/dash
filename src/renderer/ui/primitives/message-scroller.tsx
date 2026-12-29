import * as React from 'react';
import { ArrowDown } from 'lucide-react';
import {
  MessageScroller as Primitive,
  useMessageScroller,
  useMessageScrollerScrollable,
} from '@shadcn/react/message-scroller';
import { cn } from '@renderer/lib';
import { useOnResize } from '@renderer/ui/hooks';
import { Button } from './button';
import { focusRing, focusRingInset } from './styles';
import { Tooltip } from './tooltip';

/**
 * A conversation read from its end, on shadcn's Message Scroller: it opens at its
 * end and follows what is added there until the person scrolls away, and what is
 * added above leaves the lines being read in place. Its children are
 * `MessageScrollerItem`s and nothing else, as the first of them is how it tells
 * that more came above; whatever else stands over them is `above`. It has no
 * children until they are read; once they are it fades in, as one.
 */
export function MessageScroller({
  label,
  isGrowing,
  above,
  onJump,
  onEnd,
  className,
  children,
}: {
  /** The region's name for assistive tech. */
  label: string;
  /** Its end is still being written: a screen reader waits for the whole of it. */
  isGrowing: boolean;
  above?: React.ReactNode;
  /** The jump to the end was pressed: its button is about to go, and the keyboard with it. */
  onJump: () => void;
  /** It stands at its end with nothing selected, told again for each new function: items far above may go. */
  onEnd?: () => void;
  /** Of the items' own box. */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Primitive.Provider autoScroll defaultScrollPosition="end">
      <Primitive.Root className="relative min-h-0 flex-1">
        <Viewport aria-label={label} isRead={!!children} onEnd={onEnd}>
          {above}
          <Primitive.Content aria-busy={isGrowing} className={className}>
            {children}
          </Primitive.Content>
        </Viewport>
        <Primitive.Button
          // A smooth scroll would run the whole conversation past.
          behavior="auto"
          onClick={onJump}
          // The tooltip in here, not around it: its ref would lose its cleanup too.
          render={(props) => (
            <Tooltip content="Jump to the end">
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label="Jump to the end"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-raised shadow-raised transition-opacity duration-calm ease-settle hover:bg-raised data-[active=false]:opacity-0"
                {...props}
              />
            </Tooltip>
          )}
        >
          <ArrowDown size={14} strokeWidth={1.8} />
        </Primitive.Button>
      </Primitive.Root>
    </Primitive.Provider>
  );
}

const DOWN = new Set(['ArrowDown', 'End', 'PageDown', ' ']);

/** How long after the pane's height moved, or a person did something, a scroll is still its doing. */
const JUST_NOW_MS = 100;

/**
 * What scrolls. Only a person lets go of the end, by going up. The library takes
 * two more things for that, and here they take hold of it again: a wheel or key
 * that goes on down when there is no further to go (a trackpad's glide, Space on
 * a row's button), and a row that comes in as the pane gets taller, for which the
 * browser moves the scroll up.
 */
function Viewport({
  isRead,
  onEnd,
  ...props
}: Pick<React.ComponentProps<'div'>, 'aria-label' | 'children'> & {
  isRead: boolean;
  onEnd?: () => void;
}) {
  const { scrollToEnd } = useMessageScroller();
  const isAtEnd = !useMessageScrollerScrollable().end;
  const isHeld = React.useRef(isAtEnd);
  const resizedAt = React.useRef(-Infinity);
  const wentAt = React.useRef(-Infinity);
  const isPersons = () => performance.now() - wentAt.current < JUST_NOW_MS;
  const el = React.useRef<HTMLDivElement>(null);
  const observe = useOnResize<HTMLDivElement>(() => {
    resizedAt.current = performance.now();
    if (isHeld.current && !isPersons()) scrollToEnd();
  });
  // Not as the ref: the library drops the cleanup that one returns, and what it left behind would
  // keep the whole conversation in memory.
  React.useLayoutEffect(() => observe(el.current), [observe]);
  React.useEffect(() => {
    const isResizes = performance.now() - resizedAt.current < JUST_NOW_MS;
    isHeld.current = isAtEnd || (isResizes && !isPersons());
    if (!isAtEnd && isHeld.current) scrollToEnd();
  }, [isAtEnd, scrollToEnd]);
  React.useEffect(() => {
    // What is selected would go with its item.
    if (isAtEnd && getSelection()?.isCollapsed !== false) onEnd?.();
  }, [isAtEnd, onEnd]);
  const goes = (isDown: boolean) => {
    if (!isDown) wentAt.current = performance.now();
    else if (isAtEnd) scrollToEnd();
  };
  const was = React.useRef({ top: 0, content: 0, room: 0 });
  /**
   * Over a frame (a widget) the wheel is the frame's own, and only what it leaves scrolls this, with
   * no event to tell. Going up while nothing changed size is that, so it is told as a wheel is.
   */
  const noteScroll = (el: HTMLElement) => {
    const { top, content, room } = was.current;
    was.current = { top: el.scrollTop, content: el.scrollHeight, room: el.clientHeight };
    const isResized = content !== el.scrollHeight || room !== el.clientHeight;
    // Its end is at a fraction of a pixel, and a scroll there may land on either side of it.
    if (isResized || el.scrollTop > top - 1 || isPersons()) return;
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1 }));
  };
  return (
    <Primitive.Viewport
      ref={el}
      className={cn(
        'scrollbar-thin-hover size-full overflow-y-auto data-pending-scroll:invisible',
        // At its end the browser's own anchoring would hold a row in the middle as the pane gets
        // narrower, which looks like a person scrolling up; anywhere else it is wanted.
        isAtEnd && '[overflow-anchor:none]',
        // Not from the mount: the fade would be over before the rows are there. In the frame they
        // come in, the library has put it at its end before anything is painted.
        isRead && 'animate-fade-in',
        focusRing,
        focusRingInset,
      )}
      onScroll={(e) => noteScroll(e.currentTarget)}
      onWheel={(e) => goes(e.deltaY >= 0)}
      onKeyDown={(e) => goes(DOWN.has(e.key))}
      // A hand on the scrollbar, or selecting past the edge.
      onPointerMove={(e) => e.buttons > 0 && goes(false)}
      {...props}
    />
  );
}

/**
 * One message, or a row of any other kind; for one that `isNew` as it mounts,
 * room is made as it fades in, and the scroller follows. shadcn's leaves one far
 * from view unpainted (`content-visibility`); here it is drawn, as each new one
 * would be a frame at a guessed height, and the end move with it. `messageId`
 * stays the same for as long as the row does. A screen reader reads out what is
 * added to the scroller, so one that isn't new says it is not to be.
 */
export function MessageScrollerItem({
  isNew = false,
  ...props
}: Omit<React.ComponentProps<typeof Primitive.Item>, 'scrollAnchor' | 'className'> & {
  isNew?: boolean;
}) {
  // As it came: a row on screen doesn't come again.
  const [comes] = React.useState(isNew);
  return (
    <Primitive.Item
      className={comes ? 'animate-row-in' : undefined}
      aria-live={comes ? undefined : 'off'}
      {...props}
    />
  );
}

/** How far above what is in view its rows are drawn, in heights of the view. */
const NEAR = '200% 0px 0px 0px';

/**
 * Stands in `above` where more comes before the first item. Items there are, but that aren't
 * drawn, are asked for as the person comes near; its button is for those not read yet, and for
 * whoever comes to it by the keyboard.
 */
export function MessageScrollerEarlier({
  undrawn,
  onNear,
  onPress,
  children,
}: {
  /** How many items before the first are not drawn. */
  undrawn: number;
  /** Draws the stretch before the first item. */
  onNear: () => void;
  /** Its button was pressed with nothing undrawn. */
  onPress: () => void;
  children: React.ReactNode;
}) {
  const button = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (undrawn === 0 || !button.current) return;
    // Anew for each stretch: one that leaves the button as near as it was tells of nothing.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) onNear();
      },
      { scrollMargin: NEAR },
    );
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [undrawn, onNear]);
  return (
    <Button
      ref={button}
      variant="ghost"
      size="sm"
      className="mt-4 self-center"
      onClick={undrawn > 0 ? onNear : onPress}
    >
      {children}
    </Button>
  );
}
