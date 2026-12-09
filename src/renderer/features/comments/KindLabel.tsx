import type { DiffCommentKind } from '@shared/diffComments';
import { KIND_ICON } from './kindIcon';

const KIND_NAME: Record<DiffCommentKind, string> = { note: 'Note to agent', comment: 'Comment' };

/** The kind's icon and name, the same in every card. */
export function KindLabel({ kind }: { kind: DiffCommentKind }) {
  const Icon = KIND_ICON[kind];
  return (
    <span className="type-caption inline-flex items-center gap-1">
      <Icon size={14} strokeWidth={1.8} className="text-icon" />
      {KIND_NAME[kind]}
    </span>
  );
}
