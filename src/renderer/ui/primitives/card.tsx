import * as React from 'react';
import { cn } from '@renderer/lib';

/**
 * A raised sheet that sets one item apart from the surface it sits on (a
 * comment thread in a list); `elevated` for one drawn over other content.
 * A card takes no press of its own: `interactive`'s one `stretched` Button
 * inside is the card's action, so a press anywhere on it but its own
 * controls is that button's. Its hover tint
 * is an inset shadow there at rest in transparent, so only its colour
 * changes: it fades in, beside `elevated`'s shadow too, and a raised card
 * never darkens to what is under it.
 */
export function Card({
  elevated = false,
  padding = 'md',
  interactive = false,
  className,
  ...props
}: Omit<React.ComponentProps<'article'>, 'onClick' | 'onMouseDown' | 'onPointerDown'> & {
  elevated?: boolean;
  padding?: 'none' | 'md';
  interactive?: boolean;
}) {
  return (
    <article
      className={cn(
        'min-w-0 rounded-xl border border-line bg-raised text-ink',
        elevated && 'shadow-raised',
        padding === 'md' && 'p-5',
        interactive && [
          'stretch-host',
          'inset-shadow-fill inset-shadow-transparent transition-shadow duration-quick ease-settle hover:inset-shadow-hover',
        ],
        className,
      )}
      {...props}
    />
  );
}
