import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffComment } from '@shared/diffComments';
import type { Teardown } from '@renderer/platform';
import { useCommentsStore } from '../commentsStore';
import { noteListing, notesOnScreen, scopeNotes, takeMenuAsk } from '../notesOnScreen';

/*
 * The notes of the view on screen, as Go to… lists them and ⌥F9 steps them:
 * which, in what order, each row's words, and a pick shown with its menu.
 */

const PR = 'pr:github:4';
const note = (id: string, filePath: string, startLine: number, over: Partial<DiffComment> = {}) =>
  ({
    id,
    taskId: 't1',
    filePath,
    startLine,
    endLine: startLine,
    text: `note ${id}`,
    replyTo: null,
    kind: 'note',
    viewScope: 'live',
    sent: false,
    ...over,
  }) as DiffComment;

const BY_FILE = {
  'src/b.ts': [note('b9', 'src/b.ts', 9), note('b2', 'src/b.ts', 2)],
  'README.md': [note('r1', 'README.md', 1)],
  'src/a.ts': [
    note('a5', 'src/a.ts', 5),
    note('pr', 'src/a.ts', 1, { viewScope: PR, kind: 'comment' }),
    note('reply', 'src/a.ts', 3, { replyTo: 'thread' }),
  ],
};

describe('the view’s notes', () => {
  it('are its scope’s, replies left to their threads, in the tree’s order by file then line', () => {
    expect(scopeNotes(BY_FILE, 'live').map((s) => s.id)).toEqual(['a5', 'b2', 'b9', 'r1']);
    expect(scopeNotes(BY_FILE, PR).map((s) => s.id)).toEqual(['pr']);
  });

  it('take a file’s lines where its editor has them', () => {
    const lines = new Map([['b9', 1]]);
    const stops = scopeNotes(BY_FILE, 'live', (c) => lines.get(c.id) ?? c.startLine!);
    expect(stops.map((s) => [s.id, s.line])).toEqual([
      ['a5', 5],
      ['b9', 1],
      ['b2', 2],
      ['r1', 1],
    ]);
  });
});

describe('a note’s row', () => {
  it('names its file and line, and its text’s first line', () => {
    const [stop] = scopeNotes(
      { 'src/deep/app.ts': [note('n', 'src/deep/app.ts', 12, { text: 'Rename this\nand that' })] },
      'live',
    );
    expect(noteListing(stop!)).toEqual({ place: 'app.ts:12', text: 'Rename this' });
  });

  it('names only its file for a note on the whole file, which leads the file’s notes', () => {
    const stops = scopeNotes(
      {
        'app.ts': [
          note('l', 'app.ts', 1),
          note('f', 'app.ts', 1, { startLine: null, endLine: null } as Partial<DiffComment>),
        ],
      },
      'live',
    );
    expect(stops.map((s) => [s.id, s.line])).toEqual([
      ['f', 0],
      ['l', 1],
    ]);
    expect(noteListing(stops[0]!).place).toBe('app.ts');
  });
});

describe('the notes on screen', () => {
  const teardowns: Teardown[] = [];
  const show = vi.fn();
  beforeEach(() => {
    show.mockClear();
    useCommentsStore.setState({ taskId: 't1', disabled: false, byFile: BY_FILE });
  });
  afterEach(() => {
    for (const teardown of teardowns.splice(0)) teardown();
    takeMenuAsk('');
  });

  it('are none with no task’s view on screen', () => {
    expect(notesOnScreen.list()).toEqual([]);
  });

  it('are the view’s scope’s, of the task it shows', () => {
    teardowns.push(notesOnScreen.offer(() => ({ taskId: 't1', scope: PR, show })));
    expect(notesOnScreen.list().map((s) => s.id)).toEqual(['pr']);
    teardowns.push(notesOnScreen.offer(() => ({ taskId: 't2', scope: 'live', show })));
    expect(notesOnScreen.list()).toEqual([]);
  });

  it('are none while comments are off', () => {
    teardowns.push(notesOnScreen.offer(() => ({ taskId: 't1', scope: 'live', show })));
    useCommentsStore.setState({ disabled: true });
    expect(notesOnScreen.list()).toEqual([]);
  });

  it('show one where it was written, its menu asked for once it is revealed', () => {
    teardowns.push(notesOnScreen.offer(() => ({ taskId: 't1', scope: 'live', show })));
    const [first] = notesOnScreen.list();
    notesOnScreen.open(first!.note);
    expect(show).toHaveBeenCalledExactlyOnceWith('live', 'src/a.ts', 'a5');
    expect(takeMenuAsk('b2')).toBe(false);
    notesOnScreen.open(first!.note);
    expect(takeMenuAsk('a5')).toBe(true);
    expect(takeMenuAsk('a5')).toBe(false);
  });
});
