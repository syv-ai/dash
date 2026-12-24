import type { RateLimits } from './rateLimits';

export interface ContextUsage {
  used: number;
  /** The model's own window; never 0. */
  total: number;
  /** 0–100, as Claude Code reports it: of the auto-compact window, or of `total` with
   *  auto-compact off or before Claude Code 2.1.336. So not always `used / total`. */
  percentage: number;
  /** The auto-compact window `percentage` is measured against, within 10%; absent
   *  when that is `total`, while too little is used to tell, or at 100%. */
  compactWindow?: number;
}

export interface SessionCost {
  totalCostUsd: number;
  totalDurationMs: number;
  totalApiDurationMs: number;
  totalLinesAdded: number;
  totalLinesRemoved: number;
}

export interface StatusLineData {
  /** Absent when the line names no context window size. */
  contextUsage?: ContextUsage;
  cost?: SessionCost;
  rateLimits?: RateLimits;
  model?: string;
  updatedAt: number; // epoch ms
}
