/** A task's tokens and cost over every transcript of its sessions. Kept off
 *  `Task`, so a recompute doesn't re-render every view that takes the task. */
export interface TaskTokenTotals {
  totalTokens: number;
  totalCostUsd: number;
}

/** A task's token totals after a recompute. */
export interface TokenStatsUpdate extends TaskTokenTotals {
  taskId: string;
}

export interface TokenStatsRollup {
  totalTokens: number;
  totalCostUsd: number;
  taskCount: number;
}
