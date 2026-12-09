import { describe, expect, it } from 'vitest';
import { cardWidth } from '../cardWidth';

describe('cardWidth', () => {
  it('takes most of a wide editor', () => {
    expect(cardWidth(1000, 2000)).toBe(700);
  });

  it('stops shrinking at its floor in a narrow one', () => {
    expect(cardWidth(300, 2000)).toBe(360);
  });

  it('never outgrows the room the editor has', () => {
    expect(cardWidth(300, 340)).toBe(340);
  });
});
