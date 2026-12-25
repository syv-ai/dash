import { z } from 'zod';
import {
  LIMIT_KEYS,
  sameWindow,
  type AccountLimits,
  type RateLimitInfo,
  type RateLimits,
} from '@shared/rateLimits';
import type { ClaudeAccount } from '@main/services/claude';

/*
 * The usage limits of each account: one reading per limit, which every session
 * on the account updates. A session reports the limits it last heard from the
 * API, again and again while it is idle, and an old figure when it is resumed,
 * so a report counts for what it says of its age:
 *
 * - A figure other than the session's last one has just come from the API: it
 *   is taken, a lower one too (the person reset the limit on claude.ai, which
 *   leaves the reset time as it was).
 * - The session's last figure again says nothing new.
 * - The first figure of a session, or its first since Dash started, may be of
 *   any age: it is taken only when it is higher, or of a later window.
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

function isRepeat(info: RateLimitInfo, last: RateLimitInfo | undefined): boolean {
  return !!last && sameWindow(info, last) && info.usedPercentage === last.usedPercentage;
}

/** Whether `a` is of a later window than `b`, or further along in the same. */
function supersedes(a: RateLimitInfo, b: RateLimitInfo): boolean {
  return sameWindow(a, b) ? a.usedPercentage > b.usedPercentage : a.resetsAt > b.resetsAt;
}

/** Whether a report says anything its session hasn't said before. */
export function hasNews(state: LimitReadings, sessionId: string, limits: RateLimits): boolean {
  const last = state.sessions[sessionId];
  return LIMIT_KEYS.some((key) => limits[key] && !isRepeat(limits[key], last?.[key]));
}

/** The readings after a report; `heard`: Dash has had one of the session since it started. */
export function noteReport(
  state: LimitReadings,
  report: { account: ClaudeAccount; sessionId: string; limits: RateLimits; heard: boolean },
  nowMs: number,
): LimitReadings {
  const last = state.sessions[report.sessionId];
  const session = { ...last };
  const { key: accountKey, plan } = report.account;
  const planWas = state.plans[accountKey];
  const account = { ...state.accounts[accountKey] };
  for (const key of LIMIT_KEYS) {
    if (plan && planWas && plan !== planWas && !runningOf(account[key], nowMs)) delete account[key];
    const info = report.limits[key];
    if (!info || isRepeat(info, last?.[key])) continue;
    session[key] = info;
    account[key] ??= null;
    if (!isRunning(info, nowMs)) continue;
    const held = runningOf(account[key], nowMs);
    const justHeard = report.heard && last?.[key] !== undefined;
    if (justHeard || !held || supersedes(info, held)) {
      account[key] = info;
    }
  }
  return {
    account: accountKey,
    accounts: { ...state.accounts, [accountKey]: account },
    plans: plan ? { ...state.plans, [accountKey]: plan } : state.plans,
    sessions: { ...state.sessions, [report.sessionId]: session },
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

/**
 * The readings an earlier run saved. A window with no reset time would never
 * end, so it counts as ended. The sessions kept are those with a window still
 * running, the last week's. Throws on a file of another shape.
 */
export function savedReadings(json: string, nowMs: number): LimitReadings {
  const saved = readingsSchema.parse(JSON.parse(json));
  const ended = (info: RateLimitInfo) => info.resetsAt * 1000 <= nowMs;
  for (const limits of Object.values(saved.accounts)) {
    for (const key of LIMIT_KEYS) if (limits[key] && ended(limits[key])) limits[key] = null;
  }
  for (const [id, limits] of Object.entries(saved.sessions)) {
    for (const key of LIMIT_KEYS) if (limits[key] && ended(limits[key])) delete limits[key];
    if (Object.keys(limits).length === 0) delete saved.sessions[id];
  }
  return saved;
}
