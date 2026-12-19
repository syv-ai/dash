import { canDemote, canPromote } from '@shared/diffComments';
import type { DiffComment, LineComment } from '@shared/diffComments';
import type { LineRange } from '@shared/lineRange';

/** What ⌘. does on `lines`: write a note there, or act on the one already there. */
export type NoteHere = { act: 'compose'; lines: LineRange } | { act: 'menu'; comment: LineComment };

/**
 * A note or comment covering any of `lines` gets its menu, the narrowest
 * first (the one most about these lines); none, the composer opens on them.
 * A reply belongs to its thread, not to lines.
 */
export function noteHere(live: readonly LineComment[], lines: LineRange): NoteHere {
  const covering = live
    .filter((c) => c.replyTo == null && c.startLine <= lines.end && c.endLine >= lines.start)
    .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
  const comment = covering[0];
  return comment ? { act: 'menu', comment } : { act: 'compose', lines };
}

/** What the menu at a note offers. */
export type NoteAction = 'edit' | 'send' | 'promote' | 'demote' | 'delete';

/**
 * The note's menu: Edit; Send to agent for a note (where there is an agent);
 * Make it a comment where the view takes comments, or Make it a note for a
 * comment that may be one; Delete.
 */
export function noteActions(
  c: DiffComment,
  where: { canSend: boolean; canPromote: boolean },
): NoteAction[] {
  return [
    'edit',
    ...(c.kind === 'note' && where.canSend ? (['send'] as const) : []),
    ...(where.canPromote && canPromote(c) ? (['promote'] as const) : []),
    ...(canDemote(c) ? (['demote'] as const) : []),
    'delete',
  ];
}
