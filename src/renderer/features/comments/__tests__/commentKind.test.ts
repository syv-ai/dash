import { describe, expect, it } from 'vitest';
import { otherKind } from '../commentKind';

describe('otherKind', () => {
  it('flips a note to a comment and back', () => {
    expect(otherKind('note')).toBe('comment');
    expect(otherKind('comment')).toBe('note');
  });
});
