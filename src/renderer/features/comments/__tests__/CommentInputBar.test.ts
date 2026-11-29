import { describe, expect, it } from 'vitest';
import { otherKind } from '../CommentInputBar';

describe('otherKind', () => {
  it('flips a note to a comment and back', () => {
    expect(otherKind('note')).toBe('comment');
    expect(otherKind('comment')).toBe('note');
  });
});
