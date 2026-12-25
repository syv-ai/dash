import { z } from 'zod';
import {
  LIMIT_KEYS,
  sameReading,
  sameWindow,
  type AccountLimits,
  type RateLimitInfo,
  type RateLimits,
} from '@shared/rateLimits';
import type { ClaudeAccount } from '@main/services/claude';

/*
 * The usage limits of each account: one reading per limit, which every session
 * on the account updates. Claude Code reports the limits its process last heard
 * from the API: none before the process's first reply (a resumed or woken
 * session included), then the same figures again and again while it is idle. It
 * keeps them as `/clear`, `/branch` or `/resume` gives it another session id. So
 * a report counts for what it says of its age:
 *
 * - The session's last figures, or its task's under another session id, say
 *   nothing new.
 * - Other figures than the task's last have just come from the API. They are
 *   taken, lower ones too: the person reset the limit on claude.ai, which leaves
 *   the reset time as it was.
 * - A task's first figures since Dash started may be of any age: they are taken
 *   only when higher, or of a later window.
 *
 * A status line leaves out a limit the account doesn't have and one whose
 * window has ended alike. So an account keeps every limit it ever reported, and
 * one it never did is not shown; a change of plan forgets those with no window
 * running, as the new plan may not have them.
 *
 * Pure: LimitReadingsService holds the state and saves it.
 */

const infoSchema = z.object({ usedPercentage: z.number(), resetsAt: z.number() });
const limitsSchema = z.object({
  fiveHour: infoSchema.optional(),
  sevenDay: infoSchema.optional(),
});
const accountSchema = z.object({
  fiveHour: infoSchema.nullable().optional(),
  sevenDay: infoSchema.nullable().optional(),
});
const readingsSchema = z.object({
  /** The account last heard from (`claudeAccount`), the one on show; null before the first. */
  account: z.string().nullable(),
  /** Each account's reading of each limit it has reported. */
  accounts: z.record(z.string(), accountSchema),
  /** The plan each account was on when last heard from, where Claude Code says. */
  plans: z.record(z.string(), z.string()).default({}),
  /** The last figures each session reported, by Claude session id. */
  sessions: z.record(z.string(), limitsSchema),
});

export type LimitReadings = z.infer<typeof readingsSchema>;

export const NO_READINGS: LimitReadings = { account: null, accounts: {}, plans: {}, sessions: {} };

/** True while the window `info` describes is still running at `nowMs`. An
 *  unknown reset time (0) counts as running. */
function isRunning(info: RateLimitInfo, nowMs: number): boolean {
  return !info.resetsAt || info.resetsAt * 1000 > nowMs;
}

function runningOf(info: RateLimitInfo | null | undefined, nowMs: number): RateLimitInfo | null {
  return info && isRunning(info, nowMs) ? info : null;
}

/**
 * A fall up to this much is no reset: a status line comes as a reply ends, with
 * the figure from when it began, so a slower session's lands after a newer one.
 */
const LAG_PCT = 5;

/** Whether `info` replaces a reading of a window still running; `fresh`: it has just come from the API. */
function replaces(info: RateLimitInfo, held: RateLimitInfo, fresh: boolean): boolean {
  if (!sameWindow(info, held)) return fresh || info.resetsAt > held.resetsAt;
  const fall = held.usedPercentage - info.usedPercentage;
  return fall < 0 || (fresh && fall > LAG_PCT);
}

/** Whether a report says anything that `last` didn't. */
export function hasNews(limits: RateLimits, last: RateLimits | undefined): boolean {
  return LIMIT_KEYS.some((key) => limits[key] && !sameReading(limits[key], last?.[key]));
}

/**
 * The readings with a session's last figures noted, and no account's changed.
 * Only sessions with a window still running are kept, the last week's; one with
 * no reset time would never end, so it doesn't count.
 */
export function noteSession(
  state: LimitReadings,
  { sessionId, limits }: { sessionId: string; limits: RateLimits },
  nowMs: number,
): LimitReadings {
  const sessions = Object.entries({ ...state.sessions, [sessionId]: limits }).filter(([, last]) =>
    LIMIT_KEYS.some((key) => (last[key]?.resetsAt ?? 0) * 1000 > nowMs),
  );
  return { ...state, sessions: Object.fromEntries(sessions) };
}

/** The readings after a report with news, for its session and its account. */
export function noteReport(
  state: LimitReadings,
  report: { account: ClaudeAccount; sessionId: string; limits: RateLimits; fresh: boolean },
  nowMs: number,
): LimitReadings {
  const { key: accountKey, plan } = report.account;
  const planWas = state.plans[accountKey];
  const account = { ...state.accounts[accountKey] };
  for (const key of LIMIT_KEYS) {
    if (plan && planWas && plan !== planWas && !runningOf(account[key], nowMs)) delete account[key];
    const info = report.limits[key];
    if (!info) continue;
    account[key] ??= null;
    if (!isRunning(info, nowMs)) continue;
    const held = runningOf(account[key], nowMs);
    if (!held || replaces(info, held, report.fresh)) account[key] = info;
  }
  return {
    ...noteSession(state, report, nowMs),
    account: accountKey,
    accounts: { ...state.accounts, [accountKey]: account },
    plans: plan ? { ...state.plans, [accountKey]: plan } : state.plans,
  };
}

/** The limits of the account on show, null for one with no window running; null before any report. */
export function shownReadings(state: LimitReadings, nowMs: number): AccountLimits | null {
  const limits = state.accounts[state.account ?? ''];
  if (!limits) return null;
  const shown: AccountLimits = {};
  for (const key of LIMIT_KEYS) {
    if (limits[key] !== undefined) shown[key] = runningOf(limits[key], nowMs);
  }
  return shown;
}

/** The readings an earlier run saved. Throws on a file of another shape. */
export function savedReadings(json: string): LimitReadings {
  const saved = readingsSchema.safeParse(JSON.parse(json));
  // Not zod's error: it names the field, and a key here is a session id or stands for an account.
  if (!saved.success) throw new Error('the saved limit readings have another shape');
  return saved.data;
}
