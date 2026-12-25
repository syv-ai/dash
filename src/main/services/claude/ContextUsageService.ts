import { broadcast } from '@main/utils/broadcast';
import type { RateLimitInfo, RateLimits } from '@shared/rateLimits';
import type { ContextUsage, RequestTokens, StatusLineData, SessionCost } from '@shared/statusLine';

const EMIT_DEBOUNCE_MS = 500;

/** Raw JSON shape from Claude Code's statusLine (snake_case, all fields optional). */
export interface RawStatusLinePayload {
  session_id?: string;
  context_window?: {
    context_window_size?: number;
    total_input_tokens?: number;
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

/** From this share on the window comes out within 10%: half a point of the share is up to 5%, the two digits the rest. */
const MIN_PERCENTAGE_FOR_WINDOW = 10;

/** How far a window named to two digits can be off for that: half the step to the next. */
const roundingOf = (window: number) => 10 ** (Math.floor(Math.log10(window)) - 1) / 2;

/**
 * The window `percentage` is measured against, which no field names: the
 * model's own where it fits, else the auto-compact window, worked back from the
 * tokens. The percentage is a whole number, so a reading fits a range of
 * windows: one known to be an auto-compact window (`known`) stays while it fits,
 * the model's own fitting too, and then moves no further than it must. Taken anew
 * from each reading, it would change with most replies. `known` too where the
 * percentage is too small to tell, or is full: a capped 100% no longer says how
 * far past the window the tokens are.
 */
function windowOf(
  input: number,
  percentage: number,
  total: number,
  known: number | undefined,
): number | undefined {
  if (percentage < MIN_PERCENTAGE_FOR_WINDOW || percentage >= 100) return known;
  const smallest = (input / (percentage + 0.5)) * 100;
  const largest = (input / (percentage - 0.5)) * 100;
  if (known && known !== total) {
    // A name rounded past what one reading allows would else give way to the model's own at the next.
    const rounding = roundingOf(known);
    if (known + rounding >= smallest && known - rounding <= largest) return known;
  }
  if (total <= largest) return total;
  const nearest = Math.min(largest, Math.max(smallest, known ?? (input / percentage) * 100));
  // More digits than two would only be the percentage's rounding.
  return Number(nearest.toPrecision(2));
}

/** `current_usage` broken out; none unless all four are named, or when all are
 *  0 (just after a compact, which the docs say to read as empty). */
function lastRequestOf(usage: unknown): RequestTokens | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const {
    input_tokens: input,
    cache_creation_input_tokens: cacheWrite,
    cache_read_input_tokens: cacheRead,
    output_tokens: output,
  } = usage as Record<string, unknown>;
  if (
    typeof input !== 'number' ||
    typeof cacheWrite !== 'number' ||
    typeof cacheRead !== 'number' ||
    typeof output !== 'number'
  ) {
    return undefined;
  }
  return input + cacheWrite + cacheRead + output > 0
    ? { input, cacheWrite, cacheRead, output }
    : undefined;
}

/**
 * The context a status line reports, `known` its session's window so far; none
 * without a window size or any token count, as a percentage of an unknown window
 * is unknown, not 0%.
 */
function contextUsageOf(
  cw: NonNullable<RawStatusLinePayload['context_window']>,
  known: number | undefined,
): ContextUsage | undefined {
  const total = typeof cw.context_window_size === 'number' ? cw.context_window_size : 0;
  if (total <= 0) return undefined;
  const input = typeof cw.total_input_tokens === 'number' ? cw.total_input_tokens : undefined;
  // Claude Code's own figure: the only one that knows the auto-compact window.
  const reported = typeof cw.used_percentage === 'number' ? cw.used_percentage : undefined;

  let used: number;
  if (typeof cw.current_usage === 'number') {
    used = cw.current_usage;
  } else if (cw.current_usage && typeof cw.current_usage === 'object') {
    // Without the output: Claude Code's percentage counts the input alone, cached or not.
    used = Object.entries(cw.current_usage as Record<string, unknown>).reduce<number>(
      (sum, [name, v]) => sum + (typeof v === 'number' && name !== 'output_tokens' ? v : 0),
      0,
    );
  } else if (input !== undefined) {
    used = input;
  } else if (reported !== undefined) {
    // Tokens can't be worked out from the share: its window isn't named.
    return undefined;
  } else {
    // Both null: the session has had no API response yet, or has just
    // compacted. The docs say to treat it as empty
    // (code.claude.com/docs/en/statusline, context_window).
    used = 0;
  }
  const percentage = Math.max(0, Math.min(100, reported ?? (used / total) * 100));
  let window = known;
  if (reported === undefined) {
    // Dash's own share, of the model's window; at 0 there was no reply to go by.
    if (used > 0) window = total;
  } else if (input !== undefined) {
    window = windowOf(input, reported, total, known);
  }
  const lastRequest = lastRequestOf(cw.current_usage);
  return {
    used,
    total,
    percentage,
    ...(window ? { window } : {}),
    ...(lastRequest ? { lastRequest } : {}),
  };
}

/** A limit a status line reports; none without its figure, which would read as an empty window. */
function limitOf(raw: { used_percentage?: number; resets_at?: number } | undefined) {
  if (typeof raw?.used_percentage !== 'number') return undefined;
  const info: RateLimitInfo = {
    usedPercentage: raw.used_percentage,
    resetsAt: typeof raw.resets_at === 'number' ? raw.resets_at : 0,
  };
  return info;
}

function rateLimitsOf(raw: RawStatusLinePayload['rate_limits']): RateLimits | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const fiveHour = limitOf(raw.five_hour);
  const sevenDay = limitOf(raw.seven_day);
  return { ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}) };
}

/** Each task's context-window usage and session stats, from its statusLine (/hook/context). */

class ContextUsageServiceImpl {
  private statusLineData = new Map<string, StatusLineData>();
  /** The window each task's session was last known to measure against, for the model window it had. */
  private windows = new Map<string, { sessionId?: string; total: number; window: number }>();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;

  /** Takes a session's status line; none of a payload without a context window. */
  updateFromStatusLine(ptyId: string, data: RawStatusLinePayload): StatusLineData | undefined {
    // Drift in the payload (no context_window, a size that isn't a number) is
    // the contract's to report (statusLineSchema, checked in HookServer).
    const cw = data.context_window;
    if (!cw) return undefined;

    const now = Date.now();
    const last = this.windows.get(ptyId);
    // Another session, or another model, may measure against another window.
    const same = last?.sessionId === data.session_id && last?.total === cw.context_window_size;
    const usage = contextUsageOf(cw, same ? last?.window : undefined);
    if (usage?.window) {
      const { total, window } = usage;
      this.windows.set(ptyId, { sessionId: data.session_id, total, window });
    }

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

    const modelRaw = data.model;
    const model =
      typeof modelRaw === 'string' ? modelRaw : (modelRaw?.display_name ?? modelRaw?.id);

    const statusLine: StatusLineData = {
      ...(usage ? { contextUsage: usage } : {}),
      cost,
      rateLimits: rateLimitsOf(data.rate_limits),
      model: typeof model === 'string' ? model : undefined,
      updatedAt: now,
    };

    this.statusLineData.set(ptyId, statusLine);
    this.scheduleEmit();
    return statusLine;
  }

  getAllStatusLine(): Record<string, StatusLineData> {
    return Object.fromEntries(this.statusLineData);
  }

  /**
   * Forget the model `ptyId`'s status line named and the window worked out from
   * its readings, as the job that reported them is gone: the next one may run
   * another model, or with another auto-compact window.
   */
  forgetJob(ptyId: string): void {
    this.windows.delete(ptyId);
    const line = this.statusLineData.get(ptyId);
    if (!line?.model) return;
    this.statusLineData.set(ptyId, { ...line, model: undefined });
    this.scheduleEmit();
  }

  unregister(ptyId: string): void {
    this.statusLineData.delete(ptyId);
    this.windows.delete(ptyId);
    this.scheduleEmit();
  }

  stop(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.statusLineData.clear();
    this.windows.clear();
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
