import { Bot, MessageSquare } from 'lucide-react';
import type { DiffCommentKind } from '@shared/diffComments';
import { cn } from '@renderer/lib';
import { Button, Tooltip } from '@renderer/ui/primitives';
import type { Shade } from './types';

interface Props {
  /** Shade slot for the *expanded* color. Collapsed always renders muted.
   *  Null = stacked anchor → use primary (neutral) when expanded. */
  shade: Shade | null;
  state: 'collapsed' | 'expanded';
  /** The anchor's kind: a note's Bot, else a comment's speech bubble (a
   *  stack holding any comment shows the comment). */
  kind: DiffCommentKind;
  /** Count badge when ≥2 comments stack at the same anchor. */
  count?: number;
  onClick(): void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  /** Its tooltip. */
  title?: string;
}

/** The open icon's ink, on its glyph and count: its shade's, or the button
 *  ink for a stack (no shade). Shut, they take the ghost button's ink. */
const SHADE_INK: Record<Shade | 0, string> = {
  0: 'text-btn',
  1: 'text-comment-shade-1',
  2: 'text-comment-shade-2',
};

/** Gutter trigger: muted when collapsed, its shade's colour when expanded. */
export function CommentIcon({
  shade,
  state,
  kind,
  count,
  onClick,
  onMouseEnter,
  onMouseLeave,
  title,
}: Props) {
  const expanded = state === 'expanded';
  const showCount = typeof count === 'number' && count >= 2;
  const ink = expanded ? SHADE_INK[shade ?? 0] : undefined;
  return (
    <Tooltip content={title}>
      <Button
        variant="ghost"
        size="xs"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className="h-4 min-w-5"
      >
        {kind === 'note' ? (
          <Bot size={12} strokeWidth={2} className={ink} />
        ) : (
          <MessageSquare size={12} strokeWidth={2} className={ink} />
        )}
        {showCount && (
          <span className={cn('font-sans text-xs font-bold leading-none tabular-nums', ink)}>
            {count}
          </span>
        )}
      </Button>
    </Tooltip>
  );
}
