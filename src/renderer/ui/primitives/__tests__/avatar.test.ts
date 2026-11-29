import { describe, it, expect } from 'vitest';
import { initials } from '../avatar';

describe('initials', () => {
  it("takes a display name's first and last words", () => {
    expect(initials('Ann Reviewer')).toBe('AR');
    expect(initials('Ann B. Reviewer')).toBe('AR');
  });

  it("takes a login's first letter, splitting on its separators", () => {
    expect(initials('nthomsencph')).toBe('N');
    expect(initials('simo787c')).toBe('S');
    expect(initials('jo-ann_lee')).toBe('JL');
  });

  it('copes with nothing to take', () => {
    expect(initials('')).toBe('?');
    expect(initials('  -- ')).toBe('?');
  });
});
