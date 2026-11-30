import { describe, it, expect } from 'vitest';
import { baselineRises, ratchetBase } from '../baselines.mjs';

const BASE = { coverage: { lines: 48, functions: 43, branches: 43 } };

describe('baselineRises', () => {
  it('passes unchanged and raised floors', () => {
    expect(baselineRises(BASE, BASE)).toEqual([]);
    expect(baselineRises(BASE, { coverage: { lines: 50, functions: 44, branches: 43 } })).toEqual(
      [],
    );
  });

  it('fails a lowered coverage floor', () => {
    const head = { coverage: { lines: 47, functions: 43, branches: 43 } };
    expect(baselineRises(BASE, head)).toEqual(['coverage.lines 48 → 47']);
  });

  it('passes when the merge base has no baseline yet', () => {
    expect(baselineRises(null, BASE)).toEqual([]);
  });
});

describe('ratchetBase', () => {
  it('takes the argument, then RATCHET_BASE, then main', () => {
    expect(ratchetBase('dev', { RATCHET_BASE: 'origin/main' })).toBe('dev');
    expect(ratchetBase(undefined, { RATCHET_BASE: 'abc123' })).toBe('abc123');
    expect(ratchetBase(undefined, {})).toBe('main');
  });

  it('has nothing to compare with for a push with no commit before it', () => {
    expect(ratchetBase(undefined, { RATCHET_BASE: '0'.repeat(40) })).toBeNull();
  });
});
