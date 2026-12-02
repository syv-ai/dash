import { describe, expect, it } from 'vitest';
import type { Task } from '@shared/types';
import { selectProjectTokenRollup, tokenRollup } from '@renderer/state/projects';

const task = (id: string, archivedAt: string | null = null) =>
  ({ id, projectId: 'p1', archivedAt }) as Task;

describe('tokenRollup', () => {
  it("sums its tasks' totals, archived ones too, as main's per-project sum does", () => {
    const totals = {
      t1: { totalTokens: 60, totalCostUsd: 0.5 },
      t2: { totalTokens: 40, totalCostUsd: 0.25 },
      other: { totalTokens: 999, totalCostUsd: 9 },
    };
    expect(tokenRollup([task('t1'), task('t2', '2026-01-01')], totals)).toEqual({
      totalTokens: 100,
      totalCostUsd: 0.75,
      taskCount: 2,
    });
  });

  it('counts a task whose totals have not loaded as none spent, and no tasks as zero', () => {
    expect(tokenRollup([task('t1')], {})).toEqual({
      totalTokens: 0,
      totalCostUsd: 0,
      taskCount: 1,
    });
    expect(tokenRollup(undefined, {})).toEqual({ totalTokens: 0, totalCostUsd: 0, taskCount: 0 });
  });

  it("selects a project's rollup from the store's lists", () => {
    const s = {
      tasksByProject: { p1: [task('t1')], p2: [task('t2')] },
      tokenTotals: {
        t1: { totalTokens: 5, totalCostUsd: 1 },
        t2: { totalTokens: 7, totalCostUsd: 2 },
      },
    };
    expect(selectProjectTokenRollup(s, 'p2')).toEqual({
      totalTokens: 7,
      totalCostUsd: 2,
      taskCount: 1,
    });
  });
});
