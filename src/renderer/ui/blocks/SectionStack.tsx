import * as React from 'react';
import { cn, reducedMotion } from '@renderer/lib';
import { sheetSurface } from './FolderTab';

/** A section's place among those whose headings stack: its own, and how many there are. */
export interface SectionStack {
  index: number;
  count: number;
}

/** A stacked heading's height: its 36px band and the 4px that parts it from the one above. */
const STACK_STEP_PX = 40;

/** Holds what may take focus in a `stack-list`, with `above` and `below`
 *  headings stacked at its edges, so it scrolls into sight clear of them. */
export function StackClear({
  above,
  below,
  ref,
  children,
}: {
  above: number;
  below: number;
  ref?: React.Ref<HTMLDivElement>;
  children?: React.ReactNode;
}) {
  return (
    <div
      ref={ref}
      className="stack-clear"
      style={
        {
          '--stack-top': `${above * STACK_STEP_PX}px`,
          '--stack-bottom': `${below * STACK_STEP_PX}px`,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

/** A section's heading in the stack: away from its section, a press goes to
 *  the section instead of folding it. */
export function StackedHeading({
  stack: { index, count },
  onReach,
  children,
}: {
  stack: SectionStack;
  /** The section was gone to. */
  onReach: () => void;
  /** The heading, its press handler given to its button. */
  children: (onPress: (e: React.MouseEvent<HTMLButtonElement>) => void) => React.ReactNode;
}) {
  // Where the heading rests when it isn't stuck: the sticky element itself only says where it is now.
  const place = React.useRef<HTMLDivElement>(null);
  const heading = React.useRef<HTMLDivElement>(null);
  const goToSection = (e: React.MouseEvent) => {
    if (!place.current || !heading.current) return;
    const away =
      heading.current.getBoundingClientRect().top - place.current.getBoundingClientRect().top;
    if (Math.abs(away) < 1) return;
    // Radix folds on a click nothing prevented.
    e.preventDefault();
    place.current.scrollIntoView({
      block: 'start',
      behavior: reducedMotion() ? 'instant' : 'smooth',
    });
    onReach();
  };
  const below = count - index - 1;
  return (
    <>
      <StackClear ref={place} above={index} below={below} />
      <div
        ref={heading}
        className={cn('stack-heading pt-1', sheetSurface)}
        style={
          {
            '--stack-top': `${index * STACK_STEP_PX}px`,
            '--stack-bottom': `${below * STACK_STEP_PX}px`,
          } as React.CSSProperties
        }
      >
        {children(goToSection)}
      </div>
    </>
  );
}
