import type { AccountLimits, RateLimitInfo } from '@shared/rateLimits';
import type { ContextUsage } from '@shared/statusLine';
import { LIMIT_KEYS, resetClock } from '@shared/rateLimits';
import { formatResetAt, formatTokens, formatTtr, TTR_MEANING } from '@renderer/lib';
import type { LimitKey } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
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
export type LevelCell = UsageColumn & {
  kind: 'level';
  pct: number | null;
  aria: string;
  /** A limit's: a press shows every account's (`showLimits`), and this names the button. */
  pressName?: string;
};

/** Every account's limits: Settings › Usage. */
export const showLimits = (): void => useUi.getState().openSettings('usage');

/**
 * A limit's column. With no window running (it ended, and no message has
 * started the next) nothing has been used, so it reads 0%, not "—".
 */
function limitCell(
  limit: LimitKey,
  info: RateLimitInfo | null,
  { account, now }: { account: string | undefined; now: number },
): LevelCell {
  const long = LIMIT_LABELS[limit];
  const pct = info ? Math.round(info.usedPercentage) : 0;
  const resetsAt = info?.resetsAt ?? 0;
  const ttr = resetsAt ? formatTtr(resetsAt * 1000 - now) : undefined;
  const used: TooltipLine[] = [
    ...(account ? [{ label: 'Account', value: account }] : []),
    { label: 'Used', value: `${pct}%` },
  ];
  const click = `Click for ${account ? 'every account’s limits' : 'Settings › Usage'}.`;
  // The account hit it (`withLimitHit`): full, and the caption says when it's back.
  const reached = info?.reached === true;
  const caption = reached && resetsAt ? `Resets ${resetClock(resetsAt, now)}` : ttr;
  const tooltip: RichTooltip = reached
    ? {
        title: `${long} limit reached`,
        body: `Tasks pause until it resets. ${click}`,
        lines: [
          ...used,
          ...(resetsAt ? [{ label: 'Resets', value: formatResetAt(resetsAt) }] : []),
        ],
      }
    : info
      ? {
          title: `${long} limit`,
          body: ttr ? `${TTR_MEANING} ${click}` : click,
          lines: [
            ...used,
            ...(ttr ? [{ label: 'Resets', value: `${formatResetAt(resetsAt)} (${ttr})` }] : []),
          ],
        }
      : {
          title: `${long} limit`,
          body: `No window running; the next message starts one. ${click}`,
          lines: used,
        };
  const aria = reached ? `${long} limit reached` : `${long} limit used`;
  return {
    key: limit,
    kind: 'level',
    pct,
    aria,
    pressName: `${aria}, ${pct}%: show Settings › Usage`,
    caption,
    tooltip,
    label: long,
  };
}

/** The auto-compact window's share of the model's, in 5% steps: the window is known within 10%. */
const windowShare = (window: number, total: number) => Math.round((window / total) * 20) * 5;

/** How full the context is and of which window; no window is named as the share's until it is known. */
export function contextShare({ percentage, used, total, window }: ContextUsage): string {
  const tokens = `${formatTokens(used)} tokens`;
  const model = `the model's ${formatTokens(total)} window`;
  const share = `${Math.round(percentage)}%`;
  if (!window) return `${share} used (${tokens}). The model's window is ${formatTokens(total)}.`;
  if (window === total) return `${share} (${tokens}) of ${model}.`;
  return `${share} (${tokens}) of the auto-compact window, set to ~${windowShare(window, total)}% (~${formatTokens(window)}) of ${model}.`;
}

/** The session's tooltip in sentences: how full it is, then what the tokens are made of. */
function contextSentences(ctx: ContextUsage): string {
  if (!ctx.lastRequest) return contextShare(ctx);
  const { cacheRead, cacheWrite, input } = ctx.lastRequest;
  return `${contextShare(ctx)}\n${formatTokens(cacheRead)} read from cache. ${formatTokens(cacheWrite)} written to cache. ${formatTokens(input)} uncached.`;
}

function sessionCell(ctx: ContextUsage | null): LevelCell {
  const autoCompact = ctx?.window !== ctx?.total;
  return {
    key: 'session',
    kind: 'level',
    pct: ctx ? Math.round(ctx.percentage) : null,
    aria: 'Session context used',
    label: 'Session',
    // The auto-compact window is worked out, so approximate; the model's is named.
    caption: ctx?.window ? `vs ${autoCompact ? '~' : ''}${formatTokens(ctx.window)}` : undefined,
    tooltip: {
      title: 'Session context',
      body: ctx
        ? contextSentences(ctx)
        : "Context used by this task's Claude session, once it has replied.",
    },
  };
}

/**
 * The levels the usage row shows, in its order: the session's context, then
 * its account's limits, each where its setting shows it. The task rail shows
 * the same, so the two never disagree.
 */
export function levelCells({
  contextUsage,
  rateLimits,
  account,
  showSession,
  showLimits,
  now,
}: {
  contextUsage?: ContextUsage;
  rateLimits?: AccountLimits;
  /** Whose limits they are, where there are several accounts. */
  account?: string;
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
      if (info !== undefined) cells.push(limitCell(key, info, { account, now }));
    }
  }
  return cells;
}
