import type { TaskTokenTotals } from './types';

/** A task's token totals after a recompute. */
export interface TokenStatsUpdate extends TaskTokenTotals {
  taskId: string;
}

export interface TokenStatsRollup {
  totalTokens: number;
  totalCostUsd: number;
  taskCount: number;
}
