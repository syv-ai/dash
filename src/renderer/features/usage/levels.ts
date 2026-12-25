import type { AccountLimits, RateLimitInfo } from '@shared/rateLimits';
import type { ContextUsage, RequestTokens } from '@shared/statusLine';
import { LIMIT_KEYS, resetClock } from '@shared/rateLimits';
import { formatResetAt, formatTokens, formatTtr, TTR_MEANING } from '@renderer/lib';
import type { LimitKey } from '@renderer/state/runtime';
import type { RichTooltip, TooltipLine } from '@renderer/ui/primitives';

/** Each limit's name, as its column and the Usage settings label it. */
export const LIMIT_LABELS: Record<LimitKey, string> = {
  fiveHour: '5-hour',
  sevenDay: 'Weekly',
};

/** What every usage column has: its tooltip, its label, and the caption
 *  under the label (the session's window, a limit's TTR, the pace's look-back). */
export interface UsageColumn {
  key: string;
  tooltip: RichTooltip;
  label: string;
  caption?: string;
}

/** A level's column: the session's context, or a limit. */
export type LevelCell = UsageColumn & { kind: 'level'; pct: number | null; aria: string };

/**
 * A limit's column. With no window running (it ended, and no message has
 * started the next) nothing has been used, so it reads 0%, not "—".
 */
function limitCell(limit: LimitKey, info: RateLimitInfo | null, now: number): LevelCell {
  const long = LIMIT_LABELS[limit];
  const pct = info ? Math.round(info.usedPercentage) : 0;
  const resetsAt = info?.resetsAt ?? 0;
  const ttr = resetsAt ? formatTtr(resetsAt * 1000 - now) : undefined;
  const used = { label: 'Used', value: `${pct}%` };
  // The account hit it (`withLimitHit`): full, and the caption says when it's back.
  const reached = info?.reached === true;
  const caption = reached && resetsAt ? `Resets ${resetClock(resetsAt, now)}` : ttr;
  const tooltip: RichTooltip = reached
    ? {
        title: `${long} limit reached`,
        body: 'Tasks pause until it resets.',
        lines: [used, ...(resetsAt ? [{ label: 'Resets', value: formatResetAt(resetsAt) }] : [])],
      }
    : info
      ? {
          title: `${long} limit`,
          ...(ttr ? { body: TTR_MEANING } : {}),
          lines: [
            used,
            ...(ttr ? [{ label: 'Resets', value: `${formatResetAt(resetsAt)} (${ttr})` }] : []),
          ],
        }
      : {
          title: `${long} limit`,
          body: 'No window running; the next message starts one.',
          lines: [used],
        };
  return {
    key: limit,
    kind: 'level',
    pct,
    aria: reached ? `${long} limit reached` : `${long} limit used`,
    caption,
    tooltip,
    label: long,
  };
}

/** What the window's tokens are made of: they add up to its "Tokens" line. */
function windowLines({ cacheRead, cacheWrite, input }: RequestTokens): TooltipLine[] {
  return [
    { label: 'Read from cache', value: formatTokens(cacheRead) },
    { label: 'Written to cache', value: formatTokens(cacheWrite) },
    { label: 'Uncached input', value: formatTokens(input) },
  ];
}

function sessionCell(ctx: ContextUsage | null): LevelCell {
  const compactWindow = ctx?.window !== ctx?.total ? ctx?.window : undefined;
  return {
    key: 'session',
    kind: 'level',
    pct: ctx ? Math.round(ctx.percentage) : null,
    aria: 'Session context used',
    label: 'Session',
    // The auto-compact window is worked out, so approximate; the model's is named.
    caption: ctx?.window ? `vs ${compactWindow ? '~' : ''}${formatTokens(ctx.window)}` : undefined,
    tooltip: ctx
      ? {
          title: 'Session context',
          body: "Context used by this task's Claude session, as a share of its auto-compact window if it has one.",
          lines: [
            { label: 'Used', value: `${Math.round(ctx.percentage)}%` },
            { label: 'Tokens', value: formatTokens(ctx.used) },
            ...(ctx.lastRequest ? windowLines(ctx.lastRequest) : []),
            ...(compactWindow
              ? [
                  {
                    label: 'Auto-compact window',
                    value: `about ${formatTokens(compactWindow)}`,
                  },
                ]
              : []),
            { label: "Model's window", value: formatTokens(ctx.total) },
            ...(ctx.lastRequest
              ? [{ label: 'Last output, not counted', value: formatTokens(ctx.lastRequest.output) }]
              : []),
          ],
        }
      : {
          title: 'Session context',
          body: "Context used by this task's Claude session, once it has replied.",
        },
  };
}

/**
 * The levels the usage row shows, in its order: the session's context, then
 * the account's limits, each where its setting shows it. The task rail shows
 * the same, so the two never disagree.
 */
export function levelCells({
  contextUsage,
  rateLimits,
  showSession,
  showLimits,
  now,
}: {
  contextUsage?: ContextUsage;
  rateLimits?: AccountLimits;
  showSession: boolean;
  showLimits: boolean;
  now: number;
}): LevelCell[] {
  const cells: LevelCell[] = [];
  if (showSession) {
    cells.push(sessionCell(contextUsage ?? null));
  }
  if (showLimits && rateLimits) {
    for (const key of LIMIT_KEYS) {
      const info = rateLimits[key];
      // A limit the account never reported is one it may not have: no column.
      if (info !== undefined) cells.push(limitCell(key, info, now));
    }
  }
  return cells;
}
