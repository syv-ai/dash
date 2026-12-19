import { isOnLines, type DiffCommentAnchor } from '@shared/diffComments';
import { lineSpan } from '@shared/lineRange';
import { lineLabel } from '@renderer/lib';

/**
 * Where a note or comment sits, named the one way every view names it: after
 * its file in a list or a prompt (`a.ts:3-5`, or `a.ts (file)` on the whole
 * file, as a PR's file thread reads), or alone where its file is named
 * already, a bubble or the tray (`L3–5`, `File`).
 */
export function commentPlace(c: DiffCommentAnchor, path?: string): string {
  if (path === undefined) {
    return isOnLines(c) ? lineLabel({ start: c.startLine, end: c.endLine }) : 'File';
  }
  return isOnLines(c)
    ? `${path}:${lineSpan({ start: c.startLine, end: c.endLine })}`
    : `${path} (file)`;
}
