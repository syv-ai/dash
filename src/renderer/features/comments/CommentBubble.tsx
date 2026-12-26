import type { ReactNode } from 'react';
import { Anchor, Bot, MessageSquare, Pencil, Undo2, X } from 'lucide-react';
import type { DiffCommentKind } from '@shared/diffComments';
import type { Shade } from './types';
import { cn } from '@renderer/lib';
import { BubbleShell } from './BubbleShell';
import { IconButton } from '@renderer/ui/components';
import { Button } from '@renderer/ui/primitives';
import { Markdown } from '@renderer/ui/blocks';
import { zoneStop } from '@renderer/features/editor';
import { BubbleHeader } from './BubbleHeader';

interface Props {
  shade: Shade;
  /** Short label like 'L15-18' rendered above the body text. */
  meta: string;
  text: string;
  /** Already pushed to the agent — the card dims to read as "done". */
  sent: boolean;
  /** Drafted by a task's agent (a PR review draft); the person hasn't edited it yet. */
  byAgent?: boolean;
  /** Origin tag ('Commit abc1234') when the view isn't the plain working tree. */
  scopeLabel?: string;
  /** Only the bottom-most bubble in a stack shows a tail. */
  hasTail: boolean;
  /** Bubble fill intensifies when the row OR this bubble is hovered. */
  isHighlighted: boolean;
  tailLeftPx: number;
  onMouseEnter(): void;
  onMouseLeave(): void;
  /** Its Edit action: re-open the composer prefilled with this comment's text. */
  onEdit(): void;
  /** Click the in-bubble × → delete this comment. ESC is taken by the
   *  surrounding Modal, so a button is the keyboard-free path. */
  onDelete(): void;
  /** Click the in-bubble reopen control on a SENT comment → mark it unsent so
   *  it rejoins the next prompt. Only rendered when `sent`. */
  onReopen(): void;
  /** Being edited: the card fades out while the DraftBubble crossfades in, so read-only →
   *  editable reads as one morph, not an unmount + remount pop. */
  isFadingOut: boolean;
  kind: DiffCommentKind;
  /** Make this note a PR review comment (a PR's note only). */
  onPromote?(): void;
  /** Make this comment a note to the agent (a PR's line comment only). */
  onDemote?(): void;
  /** A PR line draft written on an older head of the PR: that commit. Its lines
   *  may sit on other code now, and posting the review holds it back. Null otherwise. */
  movedFrom?: string | null;
  /** Anchor a moved draft to the PR's head, where it sits now. */
  onAnchor?(): void;
  /** Where the arrows stop on it (the line its zone sits after), and what
   *  its Enter opens: its note's menu. Absent: no stop (folded, or being edited). */
  stop?: { afterLine: number; onOpen(): void };
}

/** One persisted speech-bubble card: its header (actions on hover), then its text. Editing
 *  keeps the header and turns the text into the composer (`DraftBubble`). */
export function CommentBubble({
  shade,
  meta,
  text,
  sent,
  byAgent,
  scopeLabel,
  hasTail,
  isHighlighted,
  tailLeftPx,
  onMouseEnter,
  onMouseLeave,
  onEdit,
  onDelete,
  onReopen,
  isFadingOut,
  kind,
  onPromote,
  onDemote,
  movedFrom,
  onAnchor,
  stop,
}: Props) {
  // A sent comment fades back so it reads as "already pushed" without
  // disappearing (it stays editable/removable). A bubble mid-edit takes
  // precedence and fades fully out as the draft crossfades in.
  const action = (title: string, icon: ReactNode, fn: () => void, destructive = false) => (
    <IconButton
      size="sm"
      title={title}
      variant={destructive ? 'destructive' : 'default'}
      onClick={fn}
    >
      {icon}
    </IconButton>
  );
  return (
    // The whole card, its padding too, shows the actions on hover.
    <div
      className={cn(
        'group/bubble transition-opacity duration-calm ease-settle',
        isFadingOut ? 'pointer-events-none opacity-0' : 'pointer-events-auto',
        !isFadingOut && sent && 'opacity-40',
      )}
    >
      <BubbleShell
        shade={shade}
        hasTail={hasTail}
        isHighlighted={isHighlighted}
        tailLeftPx={tailLeftPx}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        rule={kind === 'note' ? 'dashed' : 'solid'}
      >
        {stop && (
          <Button
            variant="bare"
            className="sr-only"
            aria-label={`${kind === 'note' ? 'Note' : 'Comment'} ${meta}: actions`}
            onClick={stop.onOpen}
            {...zoneStop(stop.afterLine)}
          />
        )}
        <div className="flex flex-col gap-2">
          <BubbleHeader
            kind={kind}
            meta={meta}
            scopeLabel={scopeLabel}
            byAgent={byAgent}
            sent={sent}
            movedFrom={movedFrom}
            actions={
              <div className="flex items-center opacity-0 transition-opacity group-hover/bubble:opacity-100 focus-within:opacity-100">
                {action('Edit', <Pencil size={14} strokeWidth={1.8} />, onEdit)}
                {onPromote &&
                  action(
                    'Make it a comment for the author',
                    <MessageSquare size={14} strokeWidth={1.8} />,
                    onPromote,
                  )}
                {onDemote &&
                  action('Make it a note to agent', <Bot size={14} strokeWidth={1.8} />, onDemote)}
                {movedFrom &&
                  onAnchor &&
                  action(
                    "Keep it here: it's about these lines in the PR as it is now",
                    <Anchor size={14} strokeWidth={1.8} />,
                    onAnchor,
                  )}
                {sent &&
                  action(
                    'Reopen — include in the next send',
                    <Undo2 size={14} strokeWidth={1.8} />,
                    onReopen,
                  )}
                {action('Delete', <X size={14} strokeWidth={1.8} />, onDelete, true)}
              </div>
            }
          />
          <Markdown text={text} />
        </div>
      </BubbleShell>
    </div>
  );
}
