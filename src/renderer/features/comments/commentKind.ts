import type { DiffCommentKind } from '@shared/types';

/** The other kind: what ⌘⇧N flips the composer to. */
export const otherKind = (k: DiffCommentKind): DiffCommentKind =>
  k === 'note' ? 'comment' : 'note';
