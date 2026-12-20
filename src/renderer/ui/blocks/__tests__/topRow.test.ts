import { describe, expect, it } from 'vitest';
import { TOP_ROW_COMFORT_PX as comfort, fitTopRow } from '../TopRow';

describe('fitTopRow', () => {
  // The least row: "↑3 ↓1", the gap and "All files", padding included.
  const needs = [170];

  it('shows both while the least row fits with room to spare', () => {
    expect(fitTopRow(170 + comfort, needs)).toBe('both');
    expect(fitTopRow(400, needs)).toBe('both');
  });

  it('hides the end, never letting it overlap the start, once they would touch', () => {
    expect(fitTopRow(170 + comfort - 1, needs)).toBe('start');
    expect(fitTopRow(170, needs)).toBe('start');
  });

  it('keeps the start alone before measuring', () => {
    expect(fitTopRow(400, [])).toBe('start');
  });
});
