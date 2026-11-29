import { describe, expect, it } from 'vitest';
import { followEdit, followEdits, type LineEdit } from '../lineTracking';

/** An edit from `sl:sc` to `el:ec` putting in `added` line breaks. */
const edit = (
  [sl, sc]: [number, number],
  [el, ec]: [number, number],
  added = 0,
  { startsWithBreak = false, tailEmpty = false } = {},
): LineEdit => ({
  startLine: sl,
  startColumn: sc,
  endLine: el,
  endColumn: ec,
  added,
  startsWithBreak,
  tailEmpty,
});
const lines = (startLine: number, endLine: number) => ({ startLine, endLine });
const gone = { tailEmpty: true };

describe('followEdit: a comment on lines 3..5', () => {
  it.each([
    ['a line put in above it moves it down', edit([2, 1], [2, 1], 1), lines(4, 6)],
    ['a line put in below it leaves it', edit([6, 1], [6, 1], 1), lines(3, 5)],
    ['a line put in inside it grows it', edit([4, 1], [4, 1], 1), lines(3, 6)],
    [
      'lines put in at the start of its first line move it down',
      edit([3, 1], [3, 1], 2),
      lines(5, 7),
    ],
    ['a line put in at the start of its last line is in it', edit([5, 1], [5, 1], 1), lines(3, 6)],
    ['a line put in after its end is not', edit([5, 3], [5, 3], 1, gone), lines(3, 5)],
    [
      'Enter in the middle of its last line keeps both halves',
      edit([5, 2], [5, 2], 1),
      lines(3, 6),
    ],
    [
      'Enter in the middle of its first line keeps both halves',
      edit([3, 2], [3, 2], 1),
      lines(3, 6),
    ],
    ['typing on a line leaves it', edit([4, 2], [4, 2]), lines(3, 5)],
    ['deleting its last line shrinks it', edit([5, 1], [6, 1]), lines(3, 4)],
    [
      'deleting its first line from the end of the line above',
      edit([2, 3], [3, 3], 0, gone),
      lines(3, 4),
    ],
    ['deleting lines 4..6 leaves it its first line', edit([4, 1], [7, 1]), lines(3, 3)],
    ['deleting lines 2..3 leaves it the rest', edit([2, 1], [4, 1]), lines(2, 3)],
    ['deleting a line inside it', edit([4, 1], [5, 1]), lines(3, 4)],
    [
      'deleting exactly its text leaves it the empty line',
      edit([3, 1], [5, 3], 0, gone),
      lines(3, 3),
    ],
    [
      'replacing exactly its text with lines puts it on the last',
      edit([3, 1], [5, 3], 2, gone),
      lines(5, 5),
    ],
    [
      '…unless the text begins with a line break',
      edit([3, 1], [5, 3], 2, { startsWithBreak: true, tailEmpty: true }),
      lines(3, 3),
    ],
    ['joining its last line with the next keeps it', edit([5, 3], [6, 1]), lines(3, 5)],
    ['joining the line above into its first moves it up', edit([2, 3], [3, 1]), lines(2, 4)],
    [
      'a cut from inside its first line into its last keeps both ends, joined',
      edit([3, 2], [5, 2]),
      lines(3, 3),
    ],
    [
      'a cut from above it to inside its last line keeps the rest of that line',
      edit([1, 2], [5, 2]),
      lines(1, 1),
    ],
    [
      'a cut from above it to the start of its last keeps that line',
      edit([1, 2], [5, 1]),
      lines(1, 1),
    ],
    ['a cut taking all its lines whole hides it', edit([3, 1], [6, 1]), null],
    [
      'a cut from the end of the line above to its end hides it',
      edit([2, 3], [5, 3], 0, gone),
      null,
    ],
  ])('%s', (_, change, after) => {
    expect(followEdit(lines(3, 5), change)).toEqual(after);
  });
});

describe('followEdit: a comment on one empty line, 5', () => {
  // Its start and its end are one place: lines put in there push it down,
  // as at the start of any line.
  it.each([
    ['Enter', edit([5, 1], [5, 1], 1, { startsWithBreak: true, tailEmpty: true }), lines(6, 6)],
    ['a line put in', edit([5, 1], [5, 1], 1, { tailEmpty: true }), lines(6, 6)],
    ['deleting it from the end of the line above', edit([4, 3], [5, 1]), lines(4, 4)],
    ['deleting it and the next line from its start', edit([5, 1], [6, 3], 0, gone), lines(5, 5)],
  ])('%s', (_, change, after) => {
    expect(followEdit(lines(5, 5), change)).toEqual(after);
  });
});

describe('followEdits', () => {
  it('takes several changes of one event in the text before them, whatever their order', () => {
    const above = edit([2, 1], [2, 1], 1);
    const split = edit([5, 2], [5, 2], 1);
    expect(followEdits(lines(3, 5), [above, split])).toEqual(lines(4, 7));
    expect(followEdits(lines(3, 5), [split, above])).toEqual(lines(4, 7));
  });

  it('is hidden once one change takes its lines', () => {
    expect(followEdits(lines(3, 3), [edit([3, 1], [4, 1]), edit([1, 1], [1, 1], 1)])).toBeNull();
  });
});
