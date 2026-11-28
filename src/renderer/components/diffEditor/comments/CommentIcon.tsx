import { Bot, MessageSquare } from 'lucide-react';
import type { DiffCommentKind } from '../../../../shared/types';
import { cn } from '@renderer/lib';
import { Button } from '@renderer/ui';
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
  title?: string;
}

/** The open icon's ink, held on hover: its shade's, or the button ink for a
 *  stack (no shade). */
const SHADE_INK: Record<Shade | 0, string> = {
  0: 'text-btn hover:text-btn',
  1: 'text-comment-shade-1 hover:text-comment-shade-1',
  2: 'text-comment-shade-2 hover:text-comment-shade-2',
};

/** Gutter trigger button. Colored by state: muted when collapsed, shade
 *  color when expanded. Count badge shown when count >= 2. */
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
  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      title={title}
      className={cn(
        'h-4 min-w-5 gap-0.5 px-0.75 hover:bg-btn/14',
        expanded ? SHADE_INK[shade ?? 0] : 'text-icon hover:text-ink',
      )}
    >
      {kind === 'note' ? (
        <Bot size={12} strokeWidth={2} />
      ) : (
        <MessageSquare size={12} strokeWidth={2} />
      )}
      {showCount && (
        <span className="font-sans text-xs font-bold leading-none tabular-nums">{count}</span>
      )}
    </Button>
  );
}
