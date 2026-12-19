import type { Shade } from './types';
import { CommentBubble } from './CommentBubble';
import { canDemote, canPromote, isFileComment, isMoved, isPrComment } from '@shared/diffComments';
import { lineLabel } from '@renderer/lib';
import type { DiffComment } from '@shared/diffComments';

interface Props {
  /** ≥1; >1 means stacked. */
  comments: DiffComment[];
  /** Shade per comment id — passed through from the overlay's assignment pass. */
  shadeById: ReadonlyMap<string, Shade>;
  /** Hovered comment id, or null. Drives per-bubble highlight. */
  hoveredId: string | null;
  /** Pixel offset for the tail's tip from the bubble's left edge; null for
   *  no tail (the comments on the whole file point at no line). */
  tailLeftPx: number | null;
  onBubbleHover(id: string | null): void;
  /** Dbl-click on a bubble → re-open the WIP popover prefilled with that
   *  comment's text. */
  onEdit(comment: DiffComment): void;
  onDelete(id: string): void;
  /** Click the in-bubble reopen control on a sent comment → mark it unsent. */
  onReopen(id: string): void;
  /** Origin tag for every bubble in this view (e.g. 'Commit abc1234'), or
   *  undefined in the plain working view where no tag is needed. */
  scopeLabel?: string;
  /** The comment being edited: its card fades out as the DraftBubble crossfades in. */
  editingId: string | null;
  /** In a PR view: let a note become a comment. */
  onPromote?(id: string): void;
  onDemote?(id: string): void;
  /** In a PR view, its head: a draft written on an older one shows as moved. */
  prHead?: string | null;
  /** Anchor a moved draft to the PR's head, as it sits now. */
  onAnchor?(id: string): void;
  /** The line its zone sits after, where the arrows stop on its bubbles; null: none (folded). */
  stopAfter: number | null;
  /** A bubble's Enter: its note's menu. */
  onOpenMenu(comment: DiffComment): void;
}

const metaLabel = (c: DiffComment) =>
  isFileComment(c) ? 'File' : lineLabel({ start: c.startLine, end: c.endLine });

/** A stacked card's place: 'L15' ('File' on the whole file), or 'L15 — 2 of 3' in a stack. */
export function bubbleMeta(comments: readonly DiffComment[], i: number): string {
  const c = comments[i]!;
  return comments.length >= 2 ? `${metaLabel(c)} — ${i + 1} of ${comments.length}` : metaLabel(c);
}

/** A vertical stack of one or more speech bubbles; only the bottom-most carries a tail. */
export function BubbleStack({
  comments,
  shadeById,
  hoveredId,
  tailLeftPx,
  onBubbleHover,
  onEdit,
  onDelete,
  onReopen,
  editingId,
  scopeLabel,
  onPromote,
  onDemote,
  prHead,
  onAnchor,
  stopAfter,
  onOpenMenu,
}: Props) {
  return (
    <div className="flex flex-col gap-1 pointer-events-auto">
      {comments.map((c, i) => {
        const shade = shadeById.get(c.id) ?? 1;
        const isLast = i === comments.length - 1;
        return (
          <CommentBubble
            key={c.id}
            shade={shade}
            meta={bubbleMeta(comments, i)}
            text={c.text}
            sent={c.sent}
            byAgent={c.author === 'agent'}
            scopeLabel={scopeLabel}
            hasTail={isLast && tailLeftPx !== null}
            isHighlighted={hoveredId === c.id}
            tailLeftPx={tailLeftPx ?? 0}
            onMouseEnter={() => onBubbleHover(c.id)}
            onMouseLeave={() => onBubbleHover(null)}
            onEdit={() => onEdit(c)}
            onDelete={() => onDelete(c.id)}
            onReopen={() => onReopen(c.id)}
            isFadingOut={c.id === editingId}
            kind={c.kind}
            onPromote={onPromote && canPromote(c) ? () => onPromote(c.id) : undefined}
            onDemote={onDemote && canDemote(c) ? () => onDemote(c.id) : undefined}
            // Only comments are submitted, so only they are held back.
            movedFrom={isPrComment(c) && isMoved(c, prHead) ? c.commit : null}
            onAnchor={onAnchor ? () => onAnchor(c.id) : undefined}
            stop={
              stopAfter !== null && c.id !== editingId
                ? { afterLine: stopAfter, onOpen: () => onOpenMenu(c) }
                : undefined
            }
          />
        );
      })}
    </div>
  );
}
