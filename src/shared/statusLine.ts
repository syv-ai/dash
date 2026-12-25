import type { RateLimits } from './rateLimits';

/** The last request's tokens. All but `output` are in the window, and add up to its `used`. */
export interface RequestTokens {
  /** Input neither read from the prompt cache nor written to it. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface ContextUsage {
  used: number;
  /** The model's own window; never 0. */
  total: number;
  /** 0–100, as Claude Code reports it: of the auto-compact window, or of `total` with
   *  auto-compact off or before Claude Code 2.1.336. So not always `used / total`. */
  percentage: number;
  /** The window `percentage` is measured against: `total`, or the auto-compact window,
   *  within 10%. As last known in the session: absent until enough is used to tell. */
  window?: number;
  /** Absent before the first reply, just after a compact, and when the line doesn't break it out. */
  lastRequest?: RequestTokens;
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
