import type { DiffCommentLines } from '@shared/diffComments';

/**
 * One change of a file's text, as lines: a range of the text before it, and
 * what took its place. Read off Monaco's change event (`rangeTracker`'s
 * `lineEdits`); nothing here knows Monaco.
 */
export interface LineEdit {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  /** The line breaks in the text put in. */
  added: number;
  /** The text put in begins with a line break. */
  startsWithBreak: boolean;
  /** Nothing of the old text follows the edit on its last line, as the text
   *  after the edit has it. */
  tailEmpty: boolean;
}

/**
 * Where line `line` (before the edit) is after it: none when the edit took
 * it, two when it split it (Enter in its middle). Lines above the edit stay,
 * lines below it move by the lines it put in and took out. Of the lines it
 * touches, the first is still there when the edit began after its start, the
 * last when the edit ended at its start or left some of it; the ones between
 * are gone. When neither is left, the one line the edit leaves there is the
 * first's: on its line, unless the text put in has lines and a first one of
 * its own, which then come before it.
 */
function linesAfter(line: number, edit: LineEdit): number[] {
  const { startLine: sl, endLine: el, startColumn, endColumn, added } = edit;
  if (line < sl) return [line];
  if (line > el) return [line + added - (el - sl)];
  const firstLeft = startColumn > 1;
  const lastLeft = endColumn === 1 || !edit.tailEmpty;
  const at: number[] = [];
  if (line === sl && firstLeft) at.push(sl);
  if (line === el && lastLeft) at.push(sl + added);
  if (line === sl && !firstLeft && !lastLeft) {
    at.push(added === 0 || edit.startsWithBreak ? sl : sl + added);
  }
  return at;
}

/**
 * A comment's lines after one edit: from the first to the last of its lines
 * the edit left, or null when it left none (the comment is hidden). A comment
 * is the set of lines it was written on, not a range of text: a line typed at
 * the start of its last line is in it, one typed after its end is not, and a
 * cut through it leaves it its own lines and none of a neighbour's.
 */
export function followEdit(lines: DiffCommentLines, edit: LineEdit): DiffCommentLines | null {
  const { startLine: s, endLine: e } = lines;
  const { startLine: sl, endLine: el } = edit;
  const left: number[] = [];
  // The lines of it above and below the edit: their first and last will do.
  if (s < sl) left.push(s, Math.min(e, sl - 1));
  if (e > el) left.push(...linesAfter(Math.max(s, el + 1), edit), ...linesAfter(e, edit));
  // The edit's first and last lines: the only ones of it that can be left.
  for (const line of sl === el ? [sl] : [sl, el]) {
    if (line >= s && line <= e) left.push(...linesAfter(line, edit));
  }
  if (left.length === 0) return null;
  return { startLine: Math.min(...left), endLine: Math.max(...left) };
}

/**
 * A comment's lines after one event's edits, each in the text before any of
 * them (as Monaco gives them): the lowest first, so the ones above it are
 * still where it says.
 */
export function followEdits(
  lines: DiffCommentLines,
  edits: readonly LineEdit[],
): DiffCommentLines | null {
  const bottomFirst = [...edits].sort(
    (a, b) => b.startLine - a.startLine || b.startColumn - a.startColumn,
  );
  let now: DiffCommentLines | null = lines;
  for (const edit of bottomFirst) {
    if (!now) return null;
    now = followEdit(now, edit);
  }
  return now;
}
