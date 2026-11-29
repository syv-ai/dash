import * as React from 'react';
import { cn } from '@renderer/lib';
import { focusRing } from './styles';

/**
 * A card: a raised sheet (rounded-xl, hairline) that sets one item apart from
 * the surface it sits on — a comment thread in a list, on the well.
 * `elevated` adds the floating shadow, for a card drawn over other content
 * (a thread over the code). `padding` md (20px) suits one comment; none
 * leaves it to content with its own rows (a header over a body).
 * `interactive`: the card opens something (a PR in a list): the pointer,
 * the focus ring, and on hover the hover tint laid over its fill: the inset
 * shadow is there at rest in transparent and only its colour changes, so it
 * fades in, beside `elevated`'s shadow too, and a raised card never darkens
 * to what is under it.
 */
export function Card({
  elevated = false,
  padding = 'md',
  interactive = false,
  className,
  ...props
}: React.ComponentProps<'article'> & {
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
          'cursor-pointer inset-shadow-fill inset-shadow-transparent transition-shadow duration-quick ease-settle hover:inset-shadow-hover',
          focusRing,
        ],
        className,
      )}
      {...props}
    />
  );
}
