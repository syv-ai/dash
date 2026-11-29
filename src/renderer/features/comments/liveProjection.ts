import type { LiveComment } from './types';

export interface LineRangeLite {
  startLine: number;
  endLine: number;
}
export type RangeReader = (decorationId: string) => LineRangeLite | null;

/** Return a new array where each comment's start/end is overwritten with its
 *  live decoration range. Comments whose decoration can't be read keep their
 *  prior range (the decoration was likely removed; reconciliation handles it). */
export function projectRanges(
  comments: ReadonlyArray<LiveComment>,
  read: RangeReader,
): LiveComment[] {
  return comments.map((c) => {
    const r = read(c.decorationId);
    return r ? { ...c, startLine: r.startLine, endLine: r.endLine } : c;
  });
}

/** The shape of a Monaco content-change event we care about (subset of
 *  IModelContentChangedEvent), kept minimal so it's unit-testable. */
export interface ContentChangeLite {
  isFlush: boolean;
  changes: ReadonlyArray<{ rangeOffset: number; text: string }>;
}

/** True when an edit replaced the model's whole text in one operation: a file (re)load.
 *  `@monaco-editor/react` pushes new content with `executeEdits(fullRange,
 *  { forceMoveMarkers: true })`, which collapses every decoration onto the last line
 *  (`setValue` fires a flush), so the caller re-anchors from the store. Its signature: one
 *  change at offset 0 whose inserted text is the whole document. */
export function isFullModelReplace(e: ContentChangeLite, currentValue: string): boolean {
  if (e.isFlush) return true;
  if (e.changes.length !== 1) return false;
  const only = e.changes[0]!;
  return only.rangeOffset === 0 && only.text === currentValue;
}

/** A content edit, as Monaco's IModelContentChange has it (range + replacement text). */
export interface EditChange {
  startLine: number;
  startColumn: number;
  endLine: number;
  text: string;
}

/** True when an edit deletes every line a comment is anchored to: only a pure deletion
 *  starting at or before column 1 of its first line and ending past its last (a replacement
 *  keeps one line as anchor). One ending exactly on its last line (an end-of-file block) is
 *  kept: better a stale comment than a valid one dropped. */
export function isWholeBlockDeleted(
  commentStart: number,
  commentEnd: number,
  change: EditChange,
): boolean {
  if (change.text.length > 0) return false;
  const coversStart =
    change.startLine < commentStart ||
    (change.startLine === commentStart && change.startColumn === 1);
  const coversEnd = change.endLine > commentEnd;
  return coversStart && coversEnd;
}

/** Ids of the comments whose whole anchor block was deleted by `changes`.
 *  Comment ranges and change ranges are both in pre-edit model coordinates. */
export function commentsDeletedByEdit(
  comments: ReadonlyArray<{ id: string; startLine: number; endLine: number }>,
  changes: ReadonlyArray<EditChange>,
): string[] {
  const ids: string[] = [];
  for (const c of comments) {
    if (changes.some((ch) => isWholeBlockDeleted(c.startLine, c.endLine, ch))) ids.push(c.id);
  }
  return ids;
}

/** Same ids in the same order with the same ranges: nothing moved, publish nothing new. */
export function rangesEqual(a: ReadonlyArray<LiveComment>, b: ReadonlyArray<LiveComment>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.id !== y.id || x.startLine !== y.startLine || x.endLine !== y.endLine) return false;
  }
  return true;
}
