import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@renderer/lib';
import type { Shade } from './types';

interface Props {
  shade: Shade;
  /** Only the bottom-most bubble in a stack shows a tail. */
  hasTail: boolean;
  /** Bubble fill intensifies when the row OR this bubble is hovered.
   *  Drafts pass `false`. */
  isHighlighted?: boolean;
  /** Pixel offset for the tail's tip from the bubble's left edge. */
  tailLeftPx: number;
  onMouseEnter?(): void;
  onMouseLeave?(): void;
  onDoubleClick?(): void;
  /** The kind's left rule: dashed for a note to the agent, solid for a PR
   *  comment (PR-review log D10: shape, not colour). */
  rule?: 'dashed' | 'solid';
  children: ReactNode;
}

/** Bubble chrome (rounded corners, soft shadow, downward tail), shared by CommentBubble and
 *  DraftBubble so reading and writing look alike. */
export function BubbleShell({
  shade,
  hasTail,
  isHighlighted = false,
  tailLeftPx,
  onMouseEnter,
  onMouseLeave,
  onDoubleClick,
  rule,
  children,
}: Props) {
  const tone = isHighlighted ? 'hot' : 'rest';
  return (
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onDoubleClick={onDoubleClick}
      className={cn(
        'relative rounded-xl px-4 py-6 text-base leading-relaxed text-ink/92 shadow-bubble transition-colors duration-quick ease-settle',
        FILL[shade][tone],
        rule && 'border-l-2 border-ink-3',
        rule === 'dashed' && 'border-dashed',
      )}
    >
      {children}
      {hasTail && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute -bottom-1.75 left-(--tail-left) size-0 border-x-7 border-t-7 border-x-transparent drop-shadow-bubble-tail transition-colors duration-quick ease-settle',
            TAIL[shade][tone],
          )}
          style={{ '--tail-left': `${tailLeftPx}px` } as CSSProperties}
        />
      )}
    </div>
  );
}

/** The bubble's fill in its shade, stronger while hovered; its tail the same. */
const FILL = {
  1: { rest: 'bg-comment-shade-1/8', hot: 'bg-comment-shade-1/14' },
  2: { rest: 'bg-comment-shade-2/8', hot: 'bg-comment-shade-2/14' },
} as const;
const TAIL = {
  1: { rest: 'border-t-comment-shade-1/8', hot: 'border-t-comment-shade-1/14' },
  2: { rest: 'border-t-comment-shade-2/8', hot: 'border-t-comment-shade-2/14' },
} as const;
