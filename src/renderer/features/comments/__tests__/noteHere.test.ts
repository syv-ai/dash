import { describe, expect, it } from 'vitest';
import type { LineComment } from '@shared/diffComments';
import { noteActions, noteHere } from '../noteHere';

/*
 * ⌘. on the cursor's lines: write a note there, or act on the one already
 * there, and what that note's menu offers.
 */

const PR = 'pr:github:4';
const note = (
  id: string,
  startLine: number,
  endLine = startLine,
  over: Partial<LineComment> = {},
) =>
  ({
    id,
    startLine,
    endLine,
    replyTo: null,
    kind: 'note',
    viewScope: 'live',
    ...over,
  }) as LineComment;

describe('⌘. on lines', () => {
  it('composes on them where no note covers any of them', () => {
    expect(noteHere([note('a', 1), note('b', 9)], { start: 4, end: 6 })).toEqual({
      act: 'compose',
      lines: { start: 4, end: 6 },
    });
  });

  it('opens the menu of a note covering any of them, the narrowest first', () => {
    const live = [note('wide', 1, 20), note('narrow', 5, 6)];
    expect(noteHere(live, { start: 6, end: 6 })).toMatchObject({
      act: 'menu',
      comment: { id: 'narrow' },
    });
    expect(noteHere(live, { start: 2, end: 2 })).toMatchObject({
      act: 'menu',
      comment: { id: 'wide' },
    });
  });

  it('passes over a reply, which is its thread’s', () => {
    expect(noteHere([note('r', 3, 3, { replyTo: 't1' })], { start: 3, end: 3 }).act).toBe(
      'compose',
    );
  });
});

describe('the menu at a note', () => {
  const everywhere = { canSend: true, canPromote: true };

  it('in the working tree: Edit, Send to agent, Delete', () => {
    expect(noteActions(note('a', 1), everywhere)).toEqual(['edit', 'send', 'delete']);
  });

  it('in a PR view a note can become a comment, and a comment a note', () => {
    expect(noteActions(note('a', 1, 1, { viewScope: PR }), everywhere)).toEqual([
      'edit',
      'send',
      'promote',
      'delete',
    ]);
    expect(noteActions(note('c', 1, 1, { viewScope: PR, kind: 'comment' }), everywhere)).toEqual([
      'edit',
      'demote',
      'delete',
    ]);
  });

  it('offers no send with no agent, and no comment where the view takes none', () => {
    expect(
      noteActions(note('a', 1, 1, { viewScope: PR }), { canSend: false, canPromote: false }),
    ).toEqual(['edit', 'delete']);
  });
});
