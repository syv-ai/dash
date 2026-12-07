import { describe, it, expect } from 'vitest';
import { computeCostUsd } from '../claudePricing';

const MTOK = {
  input_tokens: 1_000_000,
  output_tokens: 1_000_000,
  cache_read_input_tokens: 1_000_000,
};

describe('computeCostUsd', () => {
  it.each([
    ['claude-fable-5-2', 8 + 40 + 0.2],
    ['claude-mythos-5-1', 10 + 50 + 1],
    ['claude-opus-5-5', 4 + 20 + 0.2],
    ['claude-opus-4-7', 5 + 25 + 0.5],
    ['claude-opus-4-5-20251101', 5 + 25 + 0.5],
    ['claude-opus-4-1', 15 + 75 + 1.5],
    ['claude-sonnet-5-5', 2 + 10 + 0.1],
    ['claude-sonnet-4-6', 3 + 15 + 0.3],
    ['claude-haiku-5-5', 0.1 + 0.5 + 0.01],
    ['claude-haiku-4-5-20251001', 1 + 5 + 0.1],
    ['claude-future-9-0', 3 + 15 + 0.3],
  ])('prices %s at its list rate', (model, expected) => {
    expect(computeCostUsd(MTOK, model)).toBeCloseTo(expected, 6);
  });

  it('prices an unnamed model as Sonnet 4', () => {
    expect(computeCostUsd(MTOK, undefined)).toBeCloseTo(3 + 15 + 0.3, 6);
  });

  it('handles missing usage fields as 0', () => {
    expect(computeCostUsd({ input_tokens: 0, output_tokens: 0 }, 'claude-opus-4-7')).toBe(0);
    expect(computeCostUsd(undefined, 'claude-opus-4-7')).toBe(0);
  });

  it('includes cache-creation tokens when present (priced as input × 1.25)', () => {
    const cost = computeCostUsd(
      { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 },
      'claude-sonnet-4-6',
    );
    expect(cost).toBeCloseTo(3 * 1.25, 6);
  });
});
