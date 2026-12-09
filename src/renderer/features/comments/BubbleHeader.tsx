import type { ReactNode } from 'react';
import type { DiffCommentKind } from '@shared/diffComments';
import { Badge } from '@renderer/ui/primitives';
import { DraftBadge, MovedBadge } from './DraftBadges';
import { KindLabel } from './KindLabel';

/** A card's top line, read or edited alike: kind, lines and tags, `actions` right-aligned.
 *  It keeps an icon button's height either way, so the card doesn't move as it turns editable. */
export function BubbleHeader({
  kind,
  meta,
  scopeLabel,
  byAgent,
  sent,
  movedFrom,
  actions,
}: {
  kind: DiffCommentKind;
  /** Where it sits: 'L15' or 'L15-18', and its place in a stack. */
  meta: string;
  /** The diff it anchors to, when the view isn't the plain working tree. */
  scopeLabel?: string;
  /** Drafted by a task's agent, not yet edited by the person. */
  byAgent?: boolean;
  /** Already sent to the agent. */
  sent?: boolean;
  /** A PR line draft written on an older head of the PR: that commit. */
  movedFrom?: string | null;
  actions?: ReactNode;
}) {
  return (
    <div className="flex h-6 items-center gap-1.5">
      <KindLabel kind={kind} />
      <span className="type-caption tabular-nums">{meta}</span>
      {/* A comment for the author is only here until the review posts. */}
      {kind === 'comment' && <DraftBadge />}
      {scopeLabel && <Badge size="sm">{scopeLabel}</Badge>}
      {byAgent && <Badge size="sm">Agent</Badge>}
      {sent && <Badge size="sm">Sent</Badge>}
      {movedFrom && <MovedBadge from={movedFrom} />}
      {actions && <div className="-mr-1.5 ml-auto flex items-center">{actions}</div>}
    </div>
  );
}
