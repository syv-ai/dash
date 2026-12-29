import { z } from 'zod';
import { IpcError } from '@main/utils/errors';
import type { ActivityError, ActivityState } from '@shared/activity';
import type { PermissionMode, TaskModel } from '@shared/types';
import type { SupervisorSession } from '@shared/supervisor';
import { flagNoteText, validateExtraArgs } from '@shared/extraArgs';
import type { TaskEffort } from '@shared/effort';
import type { TaskHooks } from '@main/services/claude';
import { SUPERVISOR_STATES, SUPERVISOR_STATUSES } from '@main/claudeContract/supervisorOutput';
import { BRIDGE_ID } from '@main/claudeContract/internalSchemas';

/**
 * Pure helpers behind SupervisorService: the `claude --bg` argv, parsing
 * `claude agents --json`, and a row's activity state. No I/O, so unit tests pin
 * the research-preview CLI surface.
 */

// ── Dispatch ────────────────────────────────────────────────

export interface DispatchArgsOptions {
  /** Task name → `--name` (always passed, also on resume: a resume without it
   *  gets an auto-generated name and loses its permission flags on respawn). */
  name: string;
  permissionMode?: PermissionMode;
  /** Model alias (opus|sonnet|haiku|fable). 'default'/undefined → no --model. */
  model?: TaskModel;
  /** `--effort`; undefined → none (Claude Code decides). */
  effort?: TaskEffort | null;
  /** → `--agent`. */
  agent?: string | null;
  /** The project's text for the end of the system prompt → `--append-system-prompt`. */
  appendSystemPrompt?: string;
  /** Extra folders the session may read and edit → one `--add-dir` with all. */
  addDirs?: readonly string[];
  /** The task's settings file (buildSessionSettings) → `--settings`. */
  settingsPath?: string;
  /** Claude session UUID to continue (migrated or re-dispatched task). */
  resumeSessionId?: string | null;
  /** Start a new session as a copy of `resumeSessionId`'s conversation → `--fork-session`. */
  forkSession?: boolean;
  /** The person's own flags, as typed (`validateExtraArgs`). Placed after
   *  Dash's; a flag Dash owns refuses the dispatch (ExtraArgsError). */
  extraArgs?: string | null;
  /** Optional first prompt, always the last positional, after `--`. */
  prompt?: string;
}

/** A task's extra arguments can't be passed: they don't parse, or name a flag
 *  Dash sets itself. The message says which and why. */
export class ExtraArgsError extends IpcError {
  constructor(message: string) {
    super(message, 'VALIDATION');
    this.name = 'ExtraArgsError';
  }
}

/** What a task's `--settings` file holds. */
type SessionHookEntry = {
  matcher: string;
  hooks: { type: 'command' | 'http'; command?: string; url?: string; async?: boolean }[];
};

export interface SessionSettings {
  permissions?: { allow?: string[]; denyInsteadOfPrompting?: true };
  env?: Record<string, string>;
  hooks?: Record<string, SessionHookEntry[]>;
  statusLine?: { type: 'command'; command: string };
  attribution?: { commit: string };
  enableAllProjectMcpServers?: true;
  remoteControlAtStartup?: boolean;
  autoCompactWindow?: number;
  axScreenReader?: true;
}

/**
 * Claude Code takes this variable over the `autoCompactWindow` setting. A
 * session has its supervisor's environment, which can be the one Dash or a
 * shell happened to start it with, so leaving the variable out of a task's
 * settings doesn't unset it; an empty value there does (seen on 2.1.358).
 */
const COMPACT_WINDOW_ENV = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW';

/**
 * The task's session settings, as a file: the pre-spawned session never sees
 * the dispatch's env, but re-reads `--settings` on every respawn, and a file
 * keeps env values out of `ps`.
 */
export function buildSessionSettings(opts: {
  /** `permissions.allow` rules (the read-only dashctl commands). */
  allowTools?: string[];
  env?: Record<string, string>;
  /** Commands for every SessionStart (startup, resume, clear, compact). */
  sessionStart?: { type: 'command'; command: string }[];
  /** Commands for a SessionStart that resets the history (clear, compact). */
  onReset?: { type: 'command'; command: string }[];
  /**
   * A call that would wait on a permission prompt is denied instead (2.1.319+;
   * honoured only from user settings or `--settings`). Only `true` is written.
   */
  denyInsteadOfPrompting?: boolean;
  /** The hooks and statusLine that report the session to Dash (buildTaskHooks). */
  taskHooks?: TaskHooks;
  attribution?: { commit: string };
  /** Approve the project's `.mcp.json` servers up front (preGrantsProjectMcp). Only `true` is written. */
  preGrantProjectMcp?: boolean;
  /**
   * Start with Remote Control on, or off over the person's own default; undefined
   * leaves it to that. Not `--remote-control`: a respawn passes a job's flags
   * again, so it would come back on after the person turned it off (2.1.357).
   */
  remoteControl?: boolean;
  /** Tokens at which the session compacts; over every window the person has set
   *  elsewhere, a model's own one and COMPACT_WINDOW_ENV included. Undefined
   *  leaves it to those. */
  autoCompactWindow?: number;
  /** Draw as plain text in lines, which Dash reads for a conversation (2.1.208+). Only `true` is written. */
  asConversation?: boolean;
}): SessionSettings {
  const settings: SessionSettings = {};
  const permissions: NonNullable<SessionSettings['permissions']> = {};
  if (opts.allowTools?.length) permissions.allow = opts.allowTools;
  if (opts.denyInsteadOfPrompting) permissions.denyInsteadOfPrompting = true;
  if (Object.keys(permissions).length > 0) settings.permissions = permissions;
  if (opts.env && Object.keys(opts.env).length > 0) settings.env = opts.env;
  const hooks: Record<string, SessionHookEntry[]> = {};
  for (const [event, entries] of Object.entries(opts.taskHooks?.hooks ?? {})) {
    if (entries?.length) hooks[event] = [...entries];
  }
  const sessionStart = (hooks.SessionStart ??= []);
  if (opts.sessionStart?.length) sessionStart.push({ matcher: '', hooks: opts.sessionStart });
  if (opts.onReset?.length) {
    for (const matcher of ['clear', 'compact']) sessionStart.push({ matcher, hooks: opts.onReset });
  }
  if (sessionStart.length === 0) delete hooks.SessionStart;
  if (Object.keys(hooks).length > 0) settings.hooks = hooks;
  if (opts.taskHooks) settings.statusLine = opts.taskHooks.statusLine;
  if (opts.attribution) settings.attribution = opts.attribution;
  if (opts.preGrantProjectMcp) settings.enableAllProjectMcpServers = true;
  if (opts.remoteControl !== undefined) settings.remoteControlAtStartup = opts.remoteControl;
  if (opts.autoCompactWindow !== undefined) {
    settings.autoCompactWindow = opts.autoCompactWindow;
    settings.env = { ...settings.env, [COMPACT_WINDOW_ENV]: '' };
  }
  if (opts.asConversation) settings.axScreenReader = true;
  return settings;
}

/**
 * A dispatch's argv: Dash's flags, the person's extras, then the prompt. An
 * extra naming a flag Dash owns throws ExtraArgsError.
 */
/** The task's extra arguments, checked: throws ExtraArgsError for any a dispatch refuses. */
export function checkExtraArgs(extraArgs: string | null | undefined): { args: string[] } {
  const extra = validateExtraArgs(extraArgs);
  if (!extra.ok) {
    const why = extra.error ?? extra.blocked.map(flagNoteText).join(' ');
    throw new ExtraArgsError(`Extra arguments: ${why} Change them in Task settings.`);
  }
  return extra;
}

export function buildDispatchArgs(opts: DispatchArgsOptions): string[] {
  // Rule: no variadic flag (`--allowedTools`, …) may come directly before the
  // prompt, or the CLI reads the prompt as one more value and the job starts
  // with none. The prompt itself follows `--`, so one starting with "-" (a
  // markdown bullet) is not parsed as an option, and a variadic extra
  // (`--add-dir a b`) ends there too.
  const extra = checkExtraArgs(opts.extraArgs);
  const args: string[] = ['--bg', '--name', opts.name];
  // Always explicit: without a flag the user's own `defaultMode` applies,
  // which can be bypassPermissions behind a task Dash shows as Default.
  if (opts.permissionMode === 'bypassPermissions') {
    args.push('--dangerously-skip-permissions');
  } else {
    args.push('--permission-mode', opts.permissionMode ?? 'default');
  }
  if (opts.model && opts.model !== 'default') {
    args.push('--model', opts.model);
  }
  if (opts.effort) {
    args.push('--effort', opts.effort);
  }
  if (opts.agent) {
    args.push('--agent', opts.agent);
  }
  if (opts.appendSystemPrompt) {
    args.push('--append-system-prompt', opts.appendSystemPrompt);
  }
  // Variadic: the flags after it (or the `--`) end its list.
  if (opts.addDirs && opts.addDirs.length > 0) {
    args.push('--add-dir', ...opts.addDirs);
  }
  // Single-valued, so its position is free; a second one would replace it.
  if (opts.settingsPath) {
    args.push('--settings', opts.settingsPath);
  }
  if (opts.resumeSessionId) {
    args.push('--resume', opts.resumeSessionId);
    if (opts.forkSession) args.push('--fork-session');
  }
  args.push(...extra.args);
  if (opts.prompt) {
    args.push('--', opts.prompt);
  }
  return args;
}

/** What a job starts with: the flags of its dispatch that Dash checks. */
export interface JobLaunch {
  /** Its `--settings`; null for none. */
  settingsFile: string | null;
  /** Its `--permission-mode` as passed, `bypassPermissions` for
   *  `--dangerously-skip-permissions`; null for none. Not always a mode Dash names. */
  permissionMode: string | null;
  /** The prompt it was dispatched with, and the session that was for: a /clear takes
   *  the job on to another. `at`: when (epoch ms), null where the state doesn't say. Left out for none. */
  prompt?: { text: string; sessionId: string; at: number | null };
}

/** The single-valued flags buildDispatchArgs passes, whose value may start with `-`. */
const VALUE_FLAGS = new Set([
  '--name',
  '--model',
  '--effort',
  '--agent',
  '--append-system-prompt',
  '--resume',
]);

/**
 * What a job starts with, from its `state.json`: `respawnFlags` are the flags
 * it was dispatched with, which every respawn and wake passes again (2.1.353),
 * `intent` its prompt, whole and there from the dispatch on (seen live, 2.1.358).
 * Undefined when the state doesn't say.
 */
export function jobLaunchFrom(state: unknown): JobLaunch | undefined {
  const { respawnFlags: flags, intent, sessionId } = (state ?? {}) as Record<string, unknown>;
  if (!Array.isArray(flags) || !flags.every((f) => typeof f === 'string')) return undefined;
  const words = flags as string[];
  const launch: JobLaunch = { settingsFile: null, permissionMode: null };
  if (typeof intent === 'string' && intent && typeof sessionId === 'string') {
    launch.prompt = { text: intent, sessionId, at: jobCreatedAt(state) };
  }
  // The last one wins, as with any single-valued flag; the prompt follows `--`.
  for (let i = 0; i < words.length && words[i] !== '--'; i++) {
    const flag = words[i]!;
    const [name, inline] =
      flag.startsWith('--') && flag.includes('=')
        ? [flag.slice(0, flag.indexOf('=')), flag.slice(flag.indexOf('=') + 1)]
        : [flag, undefined];
    const value = () => inline ?? words[++i] ?? null;
    if (name === '--settings') launch.settingsFile = value();
    else if (name === '--permission-mode') launch.permissionMode = value();
    else if (name === '--dangerously-skip-permissions') launch.permissionMode = 'bypassPermissions';
    else if (VALUE_FLAGS.has(name)) value();
    else if (name === '--add-dir') while (words[i + 1] && !words[i + 1]!.startsWith('-')) i++;
  }
  return launch;
}

/**
 * The claude.ai link of a job's remote control, from its `state.json`:
 * `bridgeSessionId` is written when remote control comes on and removed when
 * the person disconnects it (a failed reconnect keeps it, 2.1.357), but outlives
 * the process, so it says "on" only for a job that is running. Null when the
 * state names no bridge, undefined when it can't say: it wasn't readable, or
 * names one Dash can't link to.
 */
export function remoteControlUrlFrom(state: unknown): string | null | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const id = (state as { bridgeSessionId?: unknown }).bridgeSessionId;
  if (id === undefined || id === null) return null;
  const match = typeof id === 'string' ? BRIDGE_ID.exec(id) : null;
  return match ? `https://claude.ai/code/session_${match[1]}` : undefined;
}

/** When a job was made (epoch ms), from its `state.json`; null when that doesn't say. */
export function jobCreatedAt(state: unknown): number | null {
  const at = Date.parse(String((state as { createdAt?: unknown } | null | undefined)?.createdAt));
  return Number.isNaN(at) ? null : at;
}

// ── `claude agents --json` ──────────────────────────────────

const rowSchema = z.looseObject({
  id: z.string().optional(),
  sessionId: z.string().optional(),
  name: z.string().optional(),
  cwd: z.string(),
  kind: z.string().optional(),
  startedAt: z.number().optional(),
  state: z.string().optional(),
  status: z.string().optional(),
  waitingFor: z.string().optional(),
  pid: z.number().optional(),
  detail: z.string().optional(),
});

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return value !== undefined && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/**
 * Parse the JSON listing. Rows that fail the loose schema are skipped, unknown
 * enum values become `undefined`, so a field change in the research-preview
 * CLI degrades to "unknown" instead of taking Dash down. Null when the output
 * is no listing Dash can read (not one, or none of its rows parse), which says
 * nothing of the sessions.
 */
export function parseAgentsJson(stdout: string): Omit<SupervisorSession, 'home'>[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const rows: Omit<SupervisorSession, 'home'>[] = [];
  for (const item of raw) {
    const parsed = rowSchema.safeParse(item);
    if (!parsed.success) continue;
    const r = parsed.data;
    rows.push({
      id: r.id,
      sessionId: r.sessionId,
      name: r.name,
      cwd: r.cwd,
      kind: r.kind === 'background' || r.id ? 'background' : 'interactive',
      startedAt: r.startedAt ?? 0,
      state: oneOf(r.state, SUPERVISOR_STATES),
      status: oneOf(r.status, SUPERVISOR_STATUSES),
      waitingFor: r.waitingFor,
      pid: r.pid,
      detail: r.detail,
    });
  }
  return raw.length > 0 && rows.length === 0 ? null : rows;
}

/**
 * Every field of a listing row. A Record over the keys, so a field added to
 * SupervisorSession fails to compile here until sameSessions compares it.
 */
const ROW_FIELDS: Record<keyof SupervisorSession, true> = {
  home: true,
  id: true,
  sessionId: true,
  name: true,
  cwd: true,
  kind: true,
  startedAt: true,
  state: true,
  status: true,
  waitingFor: true,
  pid: true,
  detail: true,
};
const ROW_KEYS = Object.keys(ROW_FIELDS) as (keyof SupervisorSession)[];

/** Whether two listings hold the same rows in the same order. */
export function sameSessions(
  a: readonly SupervisorSession[],
  b: readonly SupervisorSession[],
): boolean {
  return a.length === b.length && a.every((row, i) => ROW_KEYS.every((k) => row[k] === b[i]![k]));
}

// ── Activity mapping (design doc §6.6) ─────────────────────

export interface SupervisorActivity {
  state: ActivityState;
  error?: ActivityError;
  detail?: string;
}

export const SESSION_REMOVED_DETAIL = 'Session removed — opening the task starts a new one';
export const SESSION_SLEEPING_DETAIL = 'Sleeping — opening the task resumes it';

/** Whether a listing row's job has a process: a stopped one, or one the `--all`
 *  listing shows with no pid, is asleep. */
export function isJobRunning(row: SupervisorSession | undefined): boolean {
  return row?.pid !== undefined && row.state !== 'stopped';
}

/**
 * Dash activity for a task's job. `undefined` = the job is missing from the
 * `--all` listing (removed by `claude rm`, or the supervisor forgot it).
 */
export function activityFromSupervisor(row: SupervisorSession | undefined): SupervisorActivity {
  if (!row) return { state: 'stopped', detail: SESSION_REMOVED_DETAIL };
  if (row.state === 'failed') {
    return { state: 'error', error: { type: 'supervisor', message: row.detail } };
  }
  if (!isJobRunning(row)) {
    return { state: 'stopped', detail: SESSION_SLEEPING_DETAIL };
  }
  if (row.status === 'busy') return { state: 'busy' };
  if (row.status === 'waiting') return { state: 'waiting', detail: row.waitingFor };
  return { state: 'idle' };
}
