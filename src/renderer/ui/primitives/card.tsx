import * as React from 'react';
import { cn } from '@renderer/lib';

/** The look of what a `stretched` Button acts for: a press anywhere but its
 *  own controls is the button's, with a hover tint that is an inset shadow
 *  at rest in transparent, so only its colour changes and fades in. */
const acted = [
  'stretch-host',
  'inset-shadow-fill inset-shadow-transparent transition-shadow duration-quick ease-settle hover:inset-shadow-hover',
];

/**
 * A raised sheet that sets one item apart from the surface it sits on (a
 * comment thread in a list); `elevated` for one drawn over other content,
 * `surface="well"` for one set back from the rest (an archived task).
 * A card takes no press of its own: `interactive`'s one `stretched` Button
 * inside is the card's action, so a press anywhere on it but its own
 * controls is that button's (`CardHead` for only a part of it). Its hover
 * tint fades in beside `elevated`'s shadow too, and a raised card never
 * darkens to what is under it.
 */
export function Card({
  elevated = false,
  padding = 'md',
  interactive = false,
  surface = 'raised',
  className,
  ...props
}: Omit<React.ComponentProps<'article'>, 'onClick' | 'onMouseDown' | 'onPointerDown'> & {
  elevated?: boolean;
  padding?: 'none' | 'md';
  interactive?: boolean;
  surface?: 'raised' | 'well';
}) {
  return (
    <article
      className={cn(
        'min-w-0 rounded-xl border border-line text-ink',
        surface === 'raised' ? 'bg-raised' : 'bg-well',
        elevated && 'shadow-raised',
        padding === 'md' && 'p-5',
        interactive && acted,
        className,
      )}
      {...props}
    />
  );
}

/**
 * The part of a card one `stretched` Button inside acts for, as `Card`'s
 * `interactive` is for all of it: its head, where what follows it (an
 * item's text shown under its title) keeps the pointer, to select and copy.
 * Rounded as the card at its top, and at its bottom while nothing follows or
 * what does is folded (the card a shut `Collapsible`).
 */
export function CardHead({
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'onClick' | 'onMouseDown' | 'onPointerDown'>) {
  return (
    <div
      className={cn(
        'rounded-t-xl last:rounded-b-xl [[data-state=closed]>&]:rounded-b-xl',
        acted,
        className,
      )}
      {...props}
    />
  );
}
