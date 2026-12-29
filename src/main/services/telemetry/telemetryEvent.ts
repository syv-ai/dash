import { z } from 'zod';
import { STOP_FAILURE_ERRORS } from '@shared/activity';
import { TASK_EFFORTS } from '@shared/effort';
import { EXTRA_FLAG_NAMES } from '@shared/extraArgs';
import type { LeveledSetting, LevelScope } from '@shared/leveledSettings';
import { IPC_ERROR_CODES } from '@shared/ipcResponse';
import {
  AGE_BUCKETS,
  BOOT_BUCKETS,
  COUNT_BUCKETS,
  DURATION_BUCKETS,
  MEMORY_BUCKETS,
  MINUTES_BUCKETS,
  WINDOW_BUCKETS,
} from '@shared/telemetryBuckets';
import { RENDERER_EVENTS, type EventArgs, type RendererEventName } from '@shared/telemetryEvents';
import { PERMISSION_MODES, TASK_MODELS } from '@shared/types';
import { isDriftSource } from '@main/claudeContract/hookSchemas';
import { DRIFT_KINDS, type DriftSource } from '@main/claudeContract/types';

/** Names only a module above this one can list, handed over as it registers them. */
const registered = {
  /** An IPC channel's report key (`ipc/reportKey.ts`). */
  channel: new Set<string>(),
  /** A control API capability (`tasks.create`). */
  command: new Set<string>(),
  /** A language server's id. */
  language_id: new Set<string>(),
};

/** Let events carry these names of Dash's own code for `property`. */
export function registerNames(property: keyof typeof registered, names: Iterable<string>): void {
  for (const name of names) registered[property].add(name);
}

const registeredName = (property: keyof typeof registered) =>
  z.string().refine((name) => registered[property].has(name));

const durationBucket = z.enum(DURATION_BUCKETS);
const countBucket = z.enum(COUNT_BUCKETS);
const provider = z.enum(['github', 'ado']);
const nothing = z.strictObject({});

/* No list can hold these, so each has the shape its real values do. */
/** A release of Dash (`0.38.2`, `0.39.0-beta.1`). */
const dashVersion = z
  .string()
  .regex(/^\d{1,5}(?:\.\d{1,5}){2}(?:-(?:alpha|beta|rc)(?:\.?\d{1,5})?)?$/);
const claudeVersion = z.string().regex(/^(?:\d{1,9}(?:\.\d{1,9}){2}|unknown)$/);
/** electron-updater's, Node's or Chromium's own code (`ERR_UPDATER_…`, `HTTP_ERROR_404`, `net::ERR_…`). */
export const UPDATE_ERROR_CODE = /^(?:net::)?[A-Z][A-Z0-9_]{1,47}$/;
/** Dash's names for Claude Code's fields, or the name of one it added (`checkShape`):
 *  that word is Claude Code's, so this shape is no promise of what it says. */
const driftPath = z.string().regex(/^[\w$*.:[\]-]{1,100}$/);

/**
 * Every event Dash sends and all each may carry (docs/telemetry.md);
 * `$exception` goes through `captureException`. A property is an enum, a
 * boolean, a number, a bucket or one of the names and shapes above.
 */
const EVENTS = {
  ...RENDERER_EVENTS,

  // App lifecycle
  app_started: z.strictObject({ boot_duration_bucket: z.enum(BOOT_BUCKETS) }),
  app_closed: nothing,
  app_session: z.strictObject({
    session_duration_ms: z.number().int().min(0),
  }),
  daily_active_user: z.strictObject({
    date: z.iso.date(),
    active_minutes_bucket: z.enum(MINUTES_BUCKETS).optional(),
  }),
  usage_snapshot: z.strictObject({
    project_count: countBucket,
    open_task_count: countBucket,
    live_session_count: countBucket,
    peak_busy_sessions: countBucket.optional(),
    accounts_count: z.enum(['1', '2', '3+']),
  }),
  // What ends without an error (processEvents, TelemetryService's run marker)
  process_gone: z.strictObject({
    kind: z.enum(['renderer', 'gpu', 'utility', 'other']),
    reason: z.enum([
      'abnormal-exit',
      'killed',
      'crashed',
      'oom',
      'launch-failed',
      'integrity-failure',
      'memory-eviction',
      'unresponsive',
    ]),
  }),
  app_ended_uncleanly: z.strictObject({
    phase: z.enum(['running', 'quitting']),
    from_version: dashVersion.optional(),
  }),

  // Dash's own updates (AutoUpdateService), and setup
  app_update_available: z.strictObject({ from_version: dashVersion, to_version: dashVersion }),
  app_update_downloaded: z.strictObject({ from_version: dashVersion, to_version: dashVersion }),
  app_update_installed: z.strictObject({ from_version: dashVersion, to_version: dashVersion }),
  app_update_failed: z.strictObject({
    stage: z.enum(['check', 'download', 'install']),
    error_code: z.union([z.string().regex(UPDATE_ERROR_CODE), z.literal('unknown')]),
    from_version: dashVersion,
    to_version: dashVersion.optional(),
  }),
  claude_cli_missing: nothing,

  // Projects and tasks
  project_added: z.strictObject({ source: z.enum(['ui', 'api']) }),
  project_deleted: nothing,
  project_archived: nothing,
  project_restored: nothing,
  task_created: z.strictObject({
    kind: z.enum([
      'worktree-new-branch',
      'worktree-existing',
      'in-place-checkout',
      'in-place-no-git',
    ]),
    source: z.enum(['ui', 'api', 'builtin']),
    from_issue: z.boolean(),
    unattended: z.boolean(),
    under_main: z.boolean(),
    copied_conversation: z.boolean(),
  }),
  task_deleted: nothing,
  task_archived: nothing,
  task_restored: nothing,
  task_moved: z.strictObject({ to: z.enum(['under', 'out']) }),
  worktree_created: nothing,
  worktree_created_existing_branch: nothing,
  worktree_removed: nothing,
  session_adopted: nothing,
  account_added: nothing,
  task_account_switched: z.strictObject({ after_turn: z.boolean() }),
  setting_level_set: z.strictObject({
    setting: z.enum(['account'] satisfies LeveledSetting[]),
    level: z.enum(['task', 'project', 'app'] satisfies LevelScope['scope'][]),
  }),

  // Sessions and turns
  session_started: z.strictObject({
    resumed: z.boolean(),
    model: z.enum(TASK_MODELS),
    permission_mode: z.enum(PERMISSION_MODES),
    effort: z.enum([...TASK_EFFORTS, 'default']),
    extra_flags: z.array(z.enum(EXTRA_FLAG_NAMES)).transform((names) => names.join(',')),
  }),
  session_woken: nothing,
  session_reloaded: nothing,
  session_slept: z.strictObject({
    reason: z.enum(['manual', 'auto_sleep', 'task_archived', 'project_archived', 'quit']),
  }),
  session_restarted: nothing,
  pending_prompt_dropped: nothing,
  terminal_started: nothing,
  conversation_opened: nothing,
  conversation_message_sent: nothing,
  conversation_running_shown: nothing,
  conversation_artifact_detached: nothing,
  conversation_input_refused: z.strictObject({
    do: z.enum([
      'send',
      'takeBack',
      'interrupt',
      'cycleMode',
      'pressInPane',
      'pick',
      'open',
      'enter',
      'cancel',
      'tab',
      'search',
      'press',
      'type',
      'use',
      'slide',
    ]),
  }),
  conversation_prompt_answered: z.strictObject({ how: z.enum(['pick', 'enter', 'cancel']) }),
  scratchpad_carried: z.strictObject({ outcome: z.enum(['kept', 'waited', 'lost']) }),
  remote_control_restored: z.strictObject({
    outcome: z.enum(['reconnected', 'off_by_person', 'lost']),
  }),
  turn_completed: z.strictObject({
    duration_bucket: durationBucket,
    interrupted: z.boolean(),
    tool_call_bucket: countBucket,
    subagent_used: z.boolean(),
  }),
  turn_failed: z.strictObject({ error_type: z.enum([...STOP_FAILURE_ERRORS, 'supervisor']) }),
  wait_ended: z.strictObject({
    duration_bucket: durationBucket,
    kind: z.enum(['permission', 'question', 'elicitation', 'quota', 'unknown']),
  }),
  first_turn_started: z.strictObject({ duration_bucket: durationBucket }),

  // Review
  review_mode_entered: z.strictObject({ provider }),
  review_mode_exited: nothing,
  pr_review_submitted: z.strictObject({
    provider,
    verdict: z.enum([
      'comment',
      'approve',
      'request_changes',
      'approve_with_suggestions',
      'wait_for_author',
      'reject',
    ]),
    comment_count: z.number().int().min(0),
    ok: z.boolean(),
  }),

  // Feature use
  dashctl_called: z.strictObject({
    command: registeredName('command'),
    source: z.enum(['task', 'orchestrator']),
  }),
  dashctl_failed: z.strictObject({
    /** `unknown`: what the caller asked for is no command. */
    command: z.union([registeredName('command'), z.literal('unknown')]),
    status: z.enum(['usage', 'refused', 'not_found', 'error']),
    source: z.enum(['task', 'orchestrator']),
  }),
  auto_compact_window_set: z.strictObject({ window_bucket: z.enum(WINDOW_BUCKETS) }),
  lsp_failed: z.strictObject({ language_id: registeredName('language_id') }),

  // System health
  memory_warning_shown: z.strictObject({
    reason: z.enum(['threshold', 'pressure']),
    memory_bucket: z.enum(MEMORY_BUCKETS),
    memory_metric: z.enum(['footprint', 'rss', 'private', 'working_set']),
    live_session_count: countBucket,
  }),
  left_process_stopped: z.strictObject({
    found: z.enum(['under_session', 'by_tag']),
    task_state: z.enum(['running', 'asleep', 'archived', 'deleted']),
    outcome: z.enum(['stopped', 'already_ended', 'failed']),
  }),
  left_processes_found: z.strictObject({
    count: countBucket,
    tasks: countBucket,
    oldest: z.enum(AGE_BUCKETS),
  }),

  // Claude Code
  claude_update_detected: z.strictObject({ outdated_count: z.number().int().min(0) }),
  claude_update_restart_requested: z.strictObject({
    mode: z.enum(['now', 'whenDone']),
    outdated_count: z.number().int().min(0),
  }),
  claude_contract_drift: z.strictObject({
    claude_version: claudeVersion,
    source: z.custom<DriftSource>(isDriftSource),
    kind: z.enum(DRIFT_KINDS),
    field_path: driftPath,
  }),

  // Failures that are not exceptions
  ipc_failed: z.strictObject({
    channel: registeredName('channel'),
    error_code: z.enum(IPC_ERROR_CODES),
  }),
  git_host_abandoned: nothing,
};

type Events = typeof EVENTS;
export type TelemetryEventName = keyof Events;
/** What follows the event's name in `capture`. */
export type TelemetryEventArgs<E extends TelemetryEventName> = EventArgs<Events[E]>;

/** One event with its properties as `capture` takes them, for code that makes it apart from sending it. */
export type TelemetryEvent<E extends TelemetryEventName = TelemetryEventName> = {
  [N in E]: { event: N; properties: z.input<Events[N]> };
}[E];

const EVENT_NAMES: ReadonlySet<string> = new Set(Object.keys(EVENTS));
const RENDERER_EVENT_NAMES: ReadonlySet<string> = new Set(Object.keys(RENDERER_EVENTS));

/** A name from outside the type system that is an event's. */
export function isTelemetryEventName(name: string): name is TelemetryEventName {
  return EVENT_NAMES.has(name);
}

/** The same, of the events the renderer may send. */
export function isRendererEventName(name: string): name is RendererEventName {
  return RENDERER_EVENT_NAMES.has(name);
}

/** The properties as they are sent, or for ones off the event's schema the
 *  fault, which says where they are off it and never what was there. */
export function checkedProperties(
  event: TelemetryEventName,
  properties: unknown,
): { sent: Record<string, unknown> } | { fault: Error } {
  const parsed = EVENTS[event].safeParse(properties);
  if (parsed.success) return { sent: parsed.data };
  const off = parsed.error.issues.map(({ code, path }) => `${path.join('.') || 'all'} ${code}`);
  // The event's name is the code: a report sends that, and not the message.
  return { fault: Object.assign(new Error(`off its schema: ${off.join(', ')}`), { code: event }) };
}

/** The events sent at most once a (UTC) day, for each value of the properties named. */
const DAILY: { readonly [E in TelemetryEventName]?: readonly (keyof z.output<Events[E]>)[] } = {
  daily_active_user: [],
  usage_snapshot: [],
  left_processes_found: [],
  dashctl_called: ['command', 'source'],
  dashctl_failed: ['command', 'status'],
  sidebar_tab_shown: ['tab'],
  memory_opened: ['surface'],
  context_window_shown: [],
};

/** What a day's sending of the event is known by, of `sent` as `checkedProperties`
 *  answered it; null for one sent every time. It is kept on disk, so an event here
 *  is told apart by enum members and registered names alone. */
export function dailyKey(event: TelemetryEventName, sent: Record<string, unknown>): string | null {
  const by: readonly string[] | undefined = DAILY[event];
  return by ? [event, ...by.map((property) => sent[property])].join(' ') : null;
}

const BASE_PROPERTIES = ['app_version', 'platform', 'arch', 'is_dev', 'claude_version'];

/** Every property the event may carry, those of every event among them. */
export function propertiesOf(event: TelemetryEventName): ReadonlySet<string> {
  return new Set([...BASE_PROPERTIES, ...Object.keys(EVENTS[event].shape)]);
}

/** The properties of an `$exception` event beside its list of errors: every
 *  event's own, where it was caught, gh's version where gh couldn't read a call, and
 *  posthog-node's level. */
export const EXCEPTION_PROPERTIES: ReadonlySet<string> = new Set([
  ...BASE_PROPERTIES,
  'source',
  'channel',
  'error_code',
  'gh_version',
  'severity',
  '$exception_level',
]);

/** A launch on another version than the last one (the update took). */
export function installedUpdate(
  lastVersion: string | undefined,
  currentVersion: string,
): TelemetryEvent<'app_update_installed'> | null {
  if (!lastVersion || lastVersion === currentVersion) return null;
  return {
    event: 'app_update_installed',
    properties: { from_version: lastVersion, to_version: currentVersion },
  };
}
