import { z } from 'zod';
import { DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import {
  LIMIT_KEYS,
  sameReading,
  sameWindow,
  type AccountReading,
  type AccountLimits,
  type RateLimitInfo,
  type RateLimits,
} from '@shared/rateLimits';
import type { ClaudeAccount } from '@main/services/claude';

/*
 * The usage limits of each login: one reading per limit, which every session
 * signed in as it updates. An account of Dash is a folder, and who is signed in
 * there can change: it shows the readings of the login it has now, so two
 * accounts on one login show the same.
 *
 * Claude Code reports the limits its process last heard from the API: none before
 * the process's first reply (a resumed or woken session included), then the same
 * figures again and again while it is idle. It keeps them as `/clear`, `/branch`
 * or `/resume` gives it another session id. So a report counts for what it says of
 * its age:
 *
 * - The session's last figures, or its task's under another session id, say
 *   nothing new.
 * - Other figures than the task's last have just come from the API. They are
 *   taken, lower ones too: the person reset the limit on claude.ai, which leaves
 *   the reset time as it was.
 * - A task's first figures since Dash started may be of any age: they are taken
 *   only when higher, or of a later window, and never where the session last
 *   heard them under another login than the account has now.
 *
 * A status line leaves out a limit the account doesn't have and one whose
 * window has ended alike. So a login keeps every limit it ever reported, each
 * with the plan it was last reported under: another plan may not have it, so
 * once its window ends it shows only on that one.
 *
 * Pure: LimitReadingsService holds the state and saves it.
 */

const infoSchema = z.object({ usedPercentage: z.number(), resetsAt: z.number() });
const limitsSchema = z.object({
  fiveHour: infoSchema.optional(),
  sevenDay: infoSchema.optional(),
});
/** A login's reading of a limit, and the plan it was last reported under; null where Claude Code named none. */
const heldSchema = infoSchema.extend({ plan: z.string().nullable().default(null) });
const accountSchema = z.object({
  fiveHour: heldSchema.optional(),
  sevenDay: heldSchema.optional(),
  /** When a reply last brought them, epoch ms; null where that isn't known. */
  heardAt: z.number().nullable().default(null),
});
const readingsSchema = z.object({
  /** Who is signed in to each account of Dash, by its id, as last read (`claudeAccount`). */
  logins: z.record(z.string(), z.object({ key: z.string(), plan: z.string().nullable() })),
  /** Each login's reading of each limit it has reported, by its key. */
  accounts: z.record(z.string(), accountSchema),
  /** The last figures each session reported, by Claude session id, and the login they are of. */
  sessions: z.record(z.string(), limitsSchema.extend({ login: z.string().optional() })),
});

export type LimitReadings = z.infer<typeof readingsSchema>;

/** The file of a Dash with one account: it names the login last heard from alone. */
const oneAccountSchema = z
  .object({
    account: z.string().nullable(),
    plan: z.string().nullable().default(null),
    accounts: readingsSchema.shape.accounts,
    sessions: readingsSchema.shape.sessions,
  })
  .transform(({ account, plan, accounts, sessions }): LimitReadings => {
    const logins: LimitReadings['logins'] = account
      ? { [DEFAULT_ACCOUNT_ID]: { key: account, plan } }
      : {};
    return { logins, accounts, sessions };
  });

export const NO_READINGS: LimitReadings = { logins: {}, accounts: {}, sessions: {} };

/** The login an account's readings are filed under; one never read stands for itself. */
export function loginOf(state: LimitReadings, accountId: string): ClaudeAccount {
  return state.logins[accountId] ?? { key: `unread:${accountId}`, plan: null };
}

/** True while the window `info` describes is still running at `nowMs`. An
 *  unknown reset time (0) counts as running. */
function isRunning(info: RateLimitInfo, nowMs: number): boolean {
  return !info.resetsAt || info.resetsAt * 1000 > nowMs;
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
 * The readings with a session's last figures noted, and no login's changed.
 * Only sessions with a window still running are kept, the last week's; one with
 * no reset time would never end, so it doesn't count.
 */
export function noteSession(
  state: LimitReadings,
  { sessionId, limits, login }: { sessionId: string; limits: RateLimits; login?: string },
  nowMs: number,
): LimitReadings {
  const sessions = Object.entries({ ...state.sessions, [sessionId]: { ...limits, login } }).filter(
    ([, last]) => LIMIT_KEYS.some((key) => (last[key]?.resetsAt ?? 0) * 1000 > nowMs),
  );
  return { ...state, sessions: Object.fromEntries(sessions) };
}

/** The readings after a report with news, for its session and its login. */
export function noteReport(
  state: LimitReadings,
  report: { login: ClaudeAccount; sessionId: string; limits: RateLimits; fresh: boolean },
  nowMs: number,
): LimitReadings {
  const { key: login, plan } = report.login;
  const heardAs = state.sessions[report.sessionId]?.login;
  if (!report.fresh && heardAs && heardAs !== login) {
    return noteSession(state, { ...report, login: heardAs }, nowMs);
  }
  const reading = { heardAt: null, ...state.accounts[login] };
  if (report.fresh) reading.heardAt = nowMs;
  for (const key of LIMIT_KEYS) {
    const info = report.limits[key];
    if (!info) continue;
    const held = reading[key];
    const taken =
      !held ||
      (isRunning(info, nowMs) && (!isRunning(held, nowMs) || replaces(info, held, report.fresh)));
    reading[key] = { ...(taken ? info : held), plan };
    if (taken && !report.fresh) reading.heardAt = null;
  }
  return {
    ...noteSession(state, { ...report, login }, nowMs),
    accounts: { ...state.accounts, [login]: reading },
  };
}

/** The readings after a reply that said `limits` again: as new as it, where they are the ones the login has. */
export function noteReply(
  state: LimitReadings,
  { login, limits }: { login: string; limits: RateLimits },
  nowMs: number,
): LimitReadings {
  const reading = state.accounts[login];
  const isHeld = LIMIT_KEYS.some((key) => limits[key] && sameReading(limits[key], reading?.[key]));
  if (!reading || !isHeld) return state;
  return { ...state, accounts: { ...state.accounts, [login]: { ...reading, heardAt: nowMs } } };
}

/** The readings without the accounts Dash no longer has, nor those of a login only they had. */
export function keepAccounts(state: LimitReadings, ids: ReadonlySet<string>): LimitReadings {
  const kept = Object.entries(state.logins).filter(([id]) => ids.has(id));
  const keys = new Set(kept.map(([, login]) => login.key));
  const gone = new Set(
    Object.values(state.logins).flatMap(({ key }) => (keys.has(key) ? [] : [key])),
  );
  return {
    ...state,
    logins: Object.fromEntries(kept),
    accounts: Object.fromEntries(Object.entries(state.accounts).filter(([key]) => !gone.has(key))),
  };
}

/** A login's reading, a limit null with no window running; null when it has reported none. */
export function shownReading(
  state: LimitReadings,
  login: ClaudeAccount,
  nowMs: number,
): Omit<AccountReading, 'login'> | null {
  const reading = state.accounts[login.key];
  const limits: AccountLimits = {};
  for (const key of LIMIT_KEYS) {
    const held = reading?.[key];
    if (!held) continue;
    const { plan, ...info } = held;
    if (isRunning(info, nowMs)) limits[key] = info;
    else if (!plan || !login.plan || plan === login.plan) limits[key] = null;
  }
  if (!reading || Object.keys(limits).length === 0) return null;
  return { limits, heardAt: reading.heardAt };
}

/** The readings an earlier run saved. Throws on a file of another shape. */
export function savedReadings(json: string): LimitReadings {
  const saved = z.union([readingsSchema, oneAccountSchema]).safeParse(JSON.parse(json));
  // Not zod's error: it names the field, and a key here is a session id or stands for a login.
  if (!saved.success) throw new Error('the saved limit readings have another shape');
  return saved.data;
}
