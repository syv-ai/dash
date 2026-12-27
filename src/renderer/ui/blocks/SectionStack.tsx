import * as React from 'react';
import { flushSync } from 'react-dom';
import { cn, reducedMotion } from '@renderer/lib';
import { useMeasure, useOnResize } from '@renderer/ui/hooks';
import { sheetSurface } from './FolderTab';

/** A stacked heading's height: its 36px band and the 4px that parts it from the one above. */
const STACK_STEP_PX = 40;

/** What a list needs beside its stacked headings to stack them all: about three rows. */
const ROWS_ROOM_PX = 240;

/** The headings now away from their sections, by index, in the list around them. */
const AwayContext = React.createContext<ReadonlySet<number>>(new Set());

/** Whether a heading is held at an edge: off the mark that stands where it rests. */
function isAway(heading: Element): boolean {
  const place = heading.previousElementSibling;
  if (!place) return false;
  return Math.abs(heading.getBoundingClientRect().top - place.getBoundingClientRect().top) >= 1;
}

/** Bring a heading's section into sight under the headings before it, once its fold, if it is opening, is done. */
function scrollToSection(heading: Element): void {
  const scroll = () =>
    heading.previousElementSibling?.scrollIntoView({
      block: 'start',
      behavior: reducedMotion() ? 'instant' : 'smooth',
    });
  // Near the list's end it can only scroll as far as the section is tall, so
  // the fold opens in full first. With no motion there is nothing to wait on.
  const fold = heading.nextElementSibling?.querySelector('.collapse-grid');
  const unfolding = fold?.getAnimations?.() ?? [];
  if (unfolding.length === 0) return scroll();
  void Promise.allSettled(unfolding.map((a) => a.finished)).then(scroll);
}

/** Bring the `StackList` section that `content` is in into sight, as a press on its held heading does. */
export function showStackSection(content: Element): void {
  const heading = content.closest('.stack-section')?.querySelector('.stack-heading');
  if (heading) scrollToSection(heading);
}

/**
 * A scrolling list of `count` sections (`DetailSection`'s `stackIndex`) whose
 * headings stay in reach. With room for them all and some rows, those scrolled
 * past stack at the top edge and those still below at the bottom; a shorter
 * list holds only the heading of the section it is in. What takes focus in it
 * outside a section sits in a `StackClear`. It takes no padding: a sticky
 * heading rests inside that, and rows would show past the stack.
 */
export function StackList({
  count,
  ref,
  onKeyDown,
  children,
}: {
  count: number;
  ref?: (el: HTMLDivElement | null) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}) {
  const list = React.useRef<HTMLDivElement | null>(null);
  const [measured, size] = useMeasure<HTMLDivElement>();
  const edges = (size?.height ?? 0) >= count * STACK_STEP_PX + ROWS_ROOM_PX ? 'both' : 'top';
  const listRef = React.useCallback(
    (el: HTMLDivElement | null) => {
      list.current = el;
      ref?.(el);
      const stop = measured(el);
      return () => {
        stop?.();
        list.current = null;
        ref?.(null);
      };
    },
    [measured, ref],
  );

  const [away, setAway] = React.useState<ReadonlySet<number>>(new Set());
  const lookAgain = () => {
    const headings = [...(list.current?.querySelectorAll('.stack-heading') ?? [])];
    const next = headings.flatMap((heading, i) => (isAway(heading) ? [i] : []));
    setAway((was) =>
      next.length === was.size && next.every((i) => was.has(i)) ? was : new Set(next),
    );
  };
  // A fold, a search or a new height moves the headings with no scroll.
  const contentRef = useOnResize(lookAgain, { remeasureOn: `${edges} ${size?.height}` });

  return (
    <AwayContext value={away}>
      <div
        ref={listRef}
        data-edges={edges}
        onKeyDown={onKeyDown}
        onScroll={lookAgain}
        className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto"
        style={
          { '--stack-step': `${STACK_STEP_PX}px`, '--stack-count': count } as React.CSSProperties
        }
      >
        <div ref={contentRef}>{children}</div>
      </div>
    </AwayContext>
  );
}

/** Holds what may take focus in a `StackList`, `above` of its headings before
 *  it, so it scrolls into sight clear of those held at the edges. */
export function StackClear({ above, children }: { above: number; children: React.ReactNode }) {
  return (
    <div className="stack-clear" style={{ '--stack-above': above } as React.CSSProperties}>
      {children}
    </div>
  );
}

/** A section's heading in the stack: away from its section, a press goes to
 *  the section instead of folding it. */
export function StackedHeading({
  index,
  open,
  onOpen,
  children,
}: {
  /** Its section's place in the list. */
  index: number;
  open: boolean;
  onOpen: () => void;
  /** The heading: its button's press, and whether that press goes to the section. */
  children: (
    onPress: (e: React.MouseEvent<HTMLButtonElement>) => void,
    away: boolean,
  ) => React.ReactNode;
}) {
  const heading = React.useRef<HTMLDivElement>(null);
  const away = React.use(AwayContext).has(index);
  const goToSection = (e: React.MouseEvent) => {
    const el = heading.current;
    if (!el || !isAway(el)) return;
    // Radix folds on a click nothing prevented.
    e.preventDefault();
    if (!open) flushSync(onOpen);
    scrollToSection(el);
  };
  return (
    <>
      {/* Where the heading rests: held at an edge, it only says where it is now. */}
      <div className="stack-place" style={{ '--stack-index': index } as React.CSSProperties} />
      <div
        ref={heading}
        data-first={index === 0 || undefined}
        data-away={away || undefined}
        className={cn('stack-heading pt-1', sheetSurface)}
        style={{ '--stack-index': index } as React.CSSProperties}
      >
        {children(goToSection, away)}
      </div>
    </>
  );
}
