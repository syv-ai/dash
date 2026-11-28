import { describe, it, expect } from 'vitest';
import { baselineRises } from '../baselines.mjs';

const at = (baseline: object, known: unknown[] | null = []) => ({ baseline, known });
const BASE = {
  tests: 100,
  coverage: { lines: 48, functions: 43, branches: 43 },
  lint: { effect: 10, ipc: 5 },
};

describe('baselineRises', () => {
  it('passes unchanged baselines', () => {
    expect(baselineRises(at(BASE, [1, 2]), at(BASE, [1, 2]))).toEqual([]);
  });

  it('passes the moves P11 makes: fewer violations, counts dropped, more tests, higher floors', () => {
    const head = {
      tests: 120,
      coverage: { lines: 50, functions: 44, branches: 43 },
      lint: { effect: 3 },
    };
    expect(baselineRises(at(BASE, [1, 2]), at(head, [1]))).toEqual([]);
  });

  it('fails more known violations', () => {
    expect(baselineRises(at(BASE, [1]), at(BASE, [1, 2]))).toEqual([
      'known boundary violations 1 → 2',
    ]);
  });

  it('fails a raised lint count', () => {
    expect(baselineRises(at(BASE), at({ ...BASE, lint: { effect: 11, ipc: 5 } }))).toEqual([
      'lint.effect 10 → 11',
    ]);
  });

  it('fails a lowered test floor or coverage floor', () => {
    const head = { ...BASE, tests: 99, coverage: { lines: 47, functions: 43, branches: 43 } };
    expect(baselineRises(at(BASE), at(head))).toEqual(['tests 100 → 99', 'coverage.lines 48 → 47']);
  });

  it('passes when the merge base has no baselines yet', () => {
    expect(baselineRises(at({}, null), at(BASE, [1]))).toEqual([]);
  });
});
