import { broadcast } from '@main/utils/broadcast';
import type { RateLimits } from '@shared/rateLimits';
import type { ContextUsage, StatusLineData, SessionCost } from '@shared/statusLine';

const EMIT_DEBOUNCE_MS = 500;

/** Raw JSON shape from Claude Code's statusLine (snake_case, all fields optional). */
export interface RawStatusLinePayload {
  context_window?: {
    context_window_size?: number;
    current_usage?: number | Record<string, number> | null;
    used_percentage?: number | null;
  };
  cost?: {
    total_cost_usd?: number;
    total_duration_ms?: number;
    total_api_duration_ms?: number;
    total_lines_added?: number;
    total_lines_removed?: number;
  };
  rate_limits?: {
    five_hour?: { used_percentage?: number; resets_at?: number };
    seven_day?: { used_percentage?: number; resets_at?: number };
  };
  model?: string | { display_name?: string; id?: string };
}

/**
 * The context a status line reports; none without a window size, as a
 * percentage of an unknown window is unknown, not 0%.
 */
function contextUsageOf(
  cw: NonNullable<RawStatusLinePayload['context_window']>,
): ContextUsage | undefined {
  const total = typeof cw.context_window_size === 'number' ? cw.context_window_size : 0;
  if (total <= 0) return undefined;

  let used: number;
  if (typeof cw.current_usage === 'number') {
    used = cw.current_usage;
  } else if (cw.current_usage && typeof cw.current_usage === 'object') {
    used = Object.values(cw.current_usage as Record<string, unknown>).reduce<number>(
      (sum, v) => sum + (typeof v === 'number' ? v : 0),
      0,
    );
  } else if (typeof cw.used_percentage === 'number') {
    // Some statusLine payloads report only a percentage (no absolute
    // current_usage) — a valid shape, not an error. Derive used from it.
    used = Math.round((cw.used_percentage / 100) * total);
  } else {
    // Both null: the session has had no API response yet, or has just
    // compacted. The docs say to treat it as empty
    // (code.claude.com/docs/en/statusline, context_window).
    used = 0;
  }
  return { used, total, percentage: Math.max(0, Math.min(100, (used / total) * 100)) };
}

/** Each task's context-window usage and session stats, from its statusLine (/hook/context). */

class ContextUsageServiceImpl {
  private statusLineData = new Map<string, StatusLineData>();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;

  updateFromStatusLine(ptyId: string, data: RawStatusLinePayload): void {
    // Drift in the payload (no context_window, a size that isn't a number) is
    // the contract's to report (statusLineSchema, checked in HookServer).
    const cw = data.context_window;
    if (!cw) return;

    const now = Date.now();
    const usage = contextUsageOf(cw);

    let cost: SessionCost | undefined;
    if (data.cost && typeof data.cost === 'object') {
      const c = data.cost;
      cost = {
        totalCostUsd: typeof c.total_cost_usd === 'number' ? c.total_cost_usd : 0,
        totalDurationMs: typeof c.total_duration_ms === 'number' ? c.total_duration_ms : 0,
        totalApiDurationMs:
          typeof c.total_api_duration_ms === 'number' ? c.total_api_duration_ms : 0,
        totalLinesAdded: typeof c.total_lines_added === 'number' ? c.total_lines_added : 0,
        totalLinesRemoved: typeof c.total_lines_removed === 'number' ? c.total_lines_removed : 0,
      };
    }

    let rateLimits: RateLimits | undefined;
    if (data.rate_limits && typeof data.rate_limits === 'object') {
      rateLimits = {};
      const fh = data.rate_limits.five_hour;
      if (fh) {
        rateLimits.fiveHour = {
          usedPercentage: typeof fh.used_percentage === 'number' ? fh.used_percentage : 0,
          resetsAt: typeof fh.resets_at === 'number' ? fh.resets_at : 0,
        };
      }
      const sd = data.rate_limits.seven_day;
      if (sd) {
        rateLimits.sevenDay = {
          usedPercentage: typeof sd.used_percentage === 'number' ? sd.used_percentage : 0,
          resetsAt: typeof sd.resets_at === 'number' ? sd.resets_at : 0,
        };
      }
    }

    const modelRaw = data.model;
    const model =
      typeof modelRaw === 'string' ? modelRaw : (modelRaw?.display_name ?? modelRaw?.id);

    const statusLine: StatusLineData = {
      ...(usage ? { contextUsage: usage } : {}),
      cost,
      rateLimits,
      model: typeof model === 'string' ? model : undefined,
      updatedAt: now,
    };

    this.statusLineData.set(ptyId, statusLine);
    this.scheduleEmit();
  }

  getAllStatusLine(): Record<string, StatusLineData> {
    return Object.fromEntries(this.statusLineData);
  }

  /** Forget the model `ptyId`'s status line named, as the job that reported it is gone. */
  forgetModel(ptyId: string): void {
    const line = this.statusLineData.get(ptyId);
    if (!line?.model) return;
    this.statusLineData.set(ptyId, { ...line, model: undefined });
    this.scheduleEmit();
  }

  unregister(ptyId: string): void {
    this.statusLineData.delete(ptyId);
    this.scheduleEmit();
  }

  stop(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.statusLineData.clear();
  }

  private scheduleEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      broadcast('pty:statusLine', this.getAllStatusLine());
    }, EMIT_DEBOUNCE_MS);
  }
}

export const contextUsageService = new ContextUsageServiceImpl();
