import { describe, it, expect } from 'vitest';
import { baselineRises } from '../baselines.mjs';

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
