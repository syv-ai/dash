import type { AccountLimits, RateLimitInfo } from '@shared/rateLimits';
import type { ContextUsage } from '@shared/statusLine';
import { LIMIT_KEYS, resetClock } from '@shared/rateLimits';
import {
  formatResetAt,
  formatResetTime,
  formatTimeLeft,
  formatTokens,
  formatTtr,
  TTR_MEANING,
} from '@renderer/lib';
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
  /** An account's own column, of the account in view: its name stands out. */
  isCurrent?: boolean;
  /** A limit's: a press shows every account's (`showLimits`), and this names the button. */
  pressName?: string;
};

const CLICK_FOR_ALL = 'Click for every account’s limits.';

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
  const click = account ? CLICK_FOR_ALL : 'Click for Settings › Usage.';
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

/** One account's limits, for a column of its own. */
export interface AccountUsage {
  id: string;
  name: string;
  /** Undefined until a reply brought its figures. */
  limits: AccountLimits | undefined;
  /** Whether the task in view is on it. */
  isCurrent: boolean;
}

/** An account's limits as they read, in their order, `text` in words; a window not running reads 0%. */
export const limitFigures = (limits: AccountLimits | undefined) =>
  LIMIT_KEYS.flatMap((key) => {
    const info = limits?.[key];
    if (info === undefined) return [];
    const label = LIMIT_LABELS[key];
    const pct = Math.round(info?.usedPercentage ?? 0);
    return [{ key, label, pct, text: `${label} ${pct}%`, info }];
  });

/**
 * An account's column: the limit it has reached, else the one closest to full, named under its account
 * with the time to its reset. Of two as full the weekly one, which holds longer.
 */
function accountCell({ id, name, limits, isCurrent }: AccountUsage, now: number): LevelCell {
  const figures = limitFigures(limits);
  // One reached stops the account, however near the other is.
  const reached = figures.filter((f) => f.info?.reached);
  const fuller = (reached.length > 0 ? reached : figures).reduce<
    (typeof figures)[number] | undefined
  >((most, f) => (most && most.pct > f.pct ? most : f), undefined);
  const cell = { key: `account:${id}`, kind: 'level', label: name, isCurrent } as const;
  const title = isCurrent ? `${name}, this task’s account` : name;
  if (!fuller) {
    const aria = `${name}, no limits read yet`;
    return {
      ...cell,
      pct: null,
      aria,
      pressName: `${aria}: show Settings › Usage`,
      tooltip: { title, body: 'No figures yet. They show after its first reply.' },
    };
  }
  const state = fuller.info?.reached ? 'reached' : 'used';
  const aria = `${name}, ${fuller.label.toLowerCase()} limit ${state}`;
  const resetsAt = fuller.info?.resetsAt;
  return {
    ...cell,
    pct: fuller.pct,
    aria,
    pressName: `${aria}, ${fuller.pct}%: show Settings › Usage`,
    caption: resetsAt ? `${fuller.label} · ${formatTimeLeft(resetsAt * 1000 - now)}` : fuller.label,
    tooltip: {
      title,
      body: CLICK_FOR_ALL,
      lines: figures.map(({ label, pct, info }) => ({
        label,
        value: limitText(pct, info, now),
      })),
    },
  };
}

/** A limit in one line: "61%, resets in 3d 4h (Thu 09:00)". */
function limitText(pct: number, info: RateLimitInfo | null, now: number): string {
  if (!info) return `${pct}%, no window running`;
  const used = info.reached ? 'reached' : `${pct}%`;
  if (!info.resetsAt) return used;
  return `${used}, resets ${formatResetTime(info.resetsAt, now)} (${resetClock(info.resetsAt, now)})`;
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
 * its account's limits, or every account's, each where its setting shows it.
 * The task rail shows the same, so the two never disagree.
 */
export function levelCells({
  contextUsage,
  rateLimits,
  account,
  everyAccount,
  showSession,
  showLimits,
  now,
}: {
  contextUsage?: ContextUsage;
  rateLimits?: AccountLimits;
  /** Whose limits they are, where there are several accounts. */
  account?: string;
  /** Every account's limits, in place of the task's account's. */
  everyAccount?: readonly AccountUsage[];
  showSession: boolean;
  showLimits: boolean;
  now: number;
}): LevelCell[] {
  const cells: LevelCell[] = [];
  if (showSession) {
    cells.push(sessionCell(contextUsage ?? null));
  }
  if (!showLimits) return cells;
  if (everyAccount) return [...cells, ...everyAccount.map((a) => accountCell(a, now))];
  // A limit the account never reported is one it may not have: no column.
  for (const { key, info } of limitFigures(rateLimits)) {
    cells.push(limitCell(key, info, { account, now }));
  }
  return cells;
}
