import { describe, expect, it } from 'vitest';
import { cycleStep } from '../cycle';

describe('cycleStep', () => {
  it('steps and wraps both ways', () => {
    expect(cycleStep(['a', 'b', 'c'], 'b', 1)).toBe('c');
    expect(cycleStep(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(cycleStep(['a', 'b', 'c'], 'a', -1)).toBe('c');
  });

  it('from an item not in the order, starts at the end it steps from', () => {
    expect(cycleStep(['a', 'b'], 'x', 1)).toBe('a');
    expect(cycleStep(['a', 'b'], null, -1)).toBe('b');
  });

  it('is undefined on an empty order', () => {
    expect(cycleStep([], 'a', 1)).toBeUndefined();
  });
});
