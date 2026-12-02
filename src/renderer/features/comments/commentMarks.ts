import type { DiffComment } from '@shared/diffComments';
import type { RailMarkSource } from '@renderer/features/editor';

const firstLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) ?? '';

/** The review rail's marks for a file's line drafts and notes (reply drafts
 *  sit in their thread's card), each on its lines. */
export function commentMarks(
  comments: readonly Pick<DiffComment, 'id' | 'kind' | 'startLine' | 'endLine' | 'text'>[],
): RailMarkSource[] {
  return comments.map((c) => ({
    id: c.id,
    kind: c.kind,
    line: c.startLine,
    startLine: c.startLine,
    endLine: c.endLine,
    who: c.kind === 'note' ? 'Note to agent' : 'Comment',
    text: firstLine(c.text),
  }));
}
