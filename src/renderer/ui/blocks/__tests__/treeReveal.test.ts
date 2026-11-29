import { describe, expect, it } from 'vitest';
import { pendingReveal, type TreeReveal } from '../Tree';

/* A tree's reveal waits for its row, but never past its request (D103). */

const at = (): TreeReveal<number> => ({ at: (row) => row === 1 });

describe('pendingReveal', () => {
  it('waits on a request until it is revealed', () => {
    const asked = at();
    expect(pendingReveal(asked, null)).toBe(asked);
    expect(pendingReveal(asked, asked)).toBeNull();
  });

  it('a null request cancels the one waiting', () => {
    expect(pendingReveal(null, null)).toBeNull();
  });

  it('a new request takes the waiting one’s place', () => {
    const first = at();
    const second = at();
    expect(pendingReveal(second, first)).toBe(second);
  });
});
