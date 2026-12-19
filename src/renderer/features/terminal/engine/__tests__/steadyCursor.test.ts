import { describe, expect, it } from 'vitest';
import { steadyCursorStyle, withoutBlinkMode } from '../steadyCursor';

describe('steadyCursorStyle', () => {
  it.each([
    [[1], 2],
    [[], 2],
    [[3], 4],
    [[5], 6],
  ])('turns the blinking shape %j into its steady one, %i', (params, steady) => {
    expect(steadyCursorStyle(params)).toBe(steady);
  });

  it.each([[[0]], [[2]], [[4]], [[6]], [[7]]])('lets %j through', (params) => {
    expect(steadyCursorStyle(params)).toBeNull();
  });
});

describe('withoutBlinkMode', () => {
  it('drops the blink mode and keeps the rest', () => {
    expect(withoutBlinkMode([12])).toEqual([]);
    expect(withoutBlinkMode([25, 12, 1004])).toEqual([25, 1004]);
  });

  it('lets a DECSET without it through', () => {
    expect(withoutBlinkMode([25])).toBeNull();
    expect(withoutBlinkMode([[1, 2]])).toBeNull();
  });
});
