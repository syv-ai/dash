import { describe, expect, it } from 'vitest';
import { clampedTop } from './useCardClamp';

describe('clampedTop', () => {
  it('sits beside its mark when the card fits below it', () => {
    expect(clampedTop(300, 600, 100)).toBe(300);
  });

  it('rises to stay inside the area near its bottom', () => {
    expect(clampedTop(300, 250, 100)).toBe(146);
  });

  it('never goes above the area’s top', () => {
    expect(clampedTop(300, 50, 100)).toBe(4);
  });
});
