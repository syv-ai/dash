import { describe, expect, it } from 'vitest';
import { clampKeptReady } from '../domains';

describe('clampKeptReady', () => {
  it('clamps to 2..14, rounds, and falls back to 5', () => {
    expect(clampKeptReady(0)).toBe(2);
    expect(clampKeptReady(99)).toBe(14);
    expect(clampKeptReady(6.6)).toBe(7);
    expect(clampKeptReady(Number.NaN)).toBe(5);
  });
});
