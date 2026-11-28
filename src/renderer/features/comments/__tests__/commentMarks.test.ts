import { describe, expect, it } from 'vitest';
import { commentMarks } from '../commentMarks';

describe('commentMarks', () => {
  it('marks a note and a comment on their lines, each named for what it is', () => {
    expect(
      commentMarks([
        { id: 'n', kind: 'note', startLine: 7, endLine: 9, text: 'Check this' },
        { id: 'c', kind: 'comment', startLine: 2, endLine: 2, text: 'Typo' },
      ]),
    ).toEqual([
      {
        id: 'n',
        kind: 'note',
        line: 7,
        startLine: 7,
        endLine: 9,
        who: 'Note to agent',
        text: 'Check this',
      },
      { id: 'c', kind: 'comment', line: 2, startLine: 2, endLine: 2, who: 'Comment', text: 'Typo' },
    ]);
  });

  it('takes the first line with words, trimmed', () => {
    const [m, empty] = commentMarks([
      { id: 'n', kind: 'note', startLine: 1, endLine: 1, text: '\n  Check the guard \nmore' },
      { id: 'e', kind: 'note', startLine: 1, endLine: 1, text: ' \n' },
    ]);
    expect(m!.text).toBe('Check the guard');
    expect(empty!.text).toBe('');
  });
});
