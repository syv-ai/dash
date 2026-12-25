import { z } from 'zod';
import { LIMIT_KEYS, sameWindow, type RateLimitInfo, type RateLimits } from '@shared/rateLimits';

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
 * Pure: LimitReadingsService holds the state and saves it.
 */

const infoSchema = z.object({ usedPercentage: z.number(), resetsAt: z.number() });
const limitsSchema = z.object({
  fiveHour: infoSchema.optional(),
  sevenDay: infoSchema.optional(),
});
const readingsSchema = z.object({
  /** The account last heard from (`claudeAccount`), the one on show; null before the first. */
  account: z.string().nullable(),
  /** Each account's reading of its limits. */
  accounts: z.record(z.string(), limitsSchema),
  /** The last figures each session reported, by Claude session id. */
  sessions: z.record(z.string(), limitsSchema),
});

export type LimitReadings = z.infer<typeof readingsSchema>;

export const NO_READINGS: LimitReadings = { account: null, accounts: {}, sessions: {} };

/** True while the window `info` describes is still running at `nowMs`. An
 *  unknown reset time (0) counts as running. */
function isRunning(info: RateLimitInfo, nowMs: number): boolean {
  return !info.resetsAt || info.resetsAt * 1000 > nowMs;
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
  report: { account: string; sessionId: string; limits: RateLimits; heard: boolean },
  nowMs: number,
): LimitReadings {
  const last = state.sessions[report.sessionId];
  const session = { ...last };
  const account = { ...state.accounts[report.account] };
  for (const key of LIMIT_KEYS) {
    const info = report.limits[key];
    if (!info || isRepeat(info, last?.[key])) continue;
    session[key] = info;
    if (!isRunning(info, nowMs)) continue;
    const held = account[key];
    const justHeard = report.heard && last?.[key] !== undefined;
    if (justHeard || !held || !isRunning(held, nowMs) || supersedes(info, held)) {
      account[key] = info;
    }
  }
  return {
    account: report.account,
    accounts: { ...state.accounts, [report.account]: account },
    sessions: { ...state.sessions, [report.sessionId]: session },
  };
}

/** `limits` without the windows `keep` refuses. */
function pick(limits: RateLimits, keep: (info: RateLimitInfo) => boolean): RateLimits {
  const kept: RateLimits = {};
  for (const key of LIMIT_KEYS) {
    const info = limits[key];
    if (info && keep(info)) kept[key] = info;
  }
  return kept;
}

/** The limits of the account on show whose window is running; null when there is none. */
export function shownReadings(state: LimitReadings, nowMs: number): RateLimits | null {
  const limits = pick(state.accounts[state.account ?? ''] ?? {}, (info) => isRunning(info, nowMs));
  return Object.keys(limits).length > 0 ? limits : null;
}

/**
 * The readings an earlier run saved. Only windows still running count, so the
 * sessions kept are those of the last week; one with no reset time would never
 * end, so it goes too. Throws on a file of another shape.
 */
export function savedReadings(json: string, nowMs: number): LimitReadings {
  const saved = readingsSchema.parse(JSON.parse(json));
  const running = (all: Record<string, RateLimits>) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([id, limits]) => {
        const kept = pick(limits, (info) => info.resetsAt * 1000 > nowMs);
        return Object.keys(kept).length > 0 ? [[id, kept]] : [];
      }),
    );
  return { ...saved, accounts: running(saved.accounts), sessions: running(saved.sessions) };
}
