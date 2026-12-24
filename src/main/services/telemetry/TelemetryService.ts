import { app } from 'electron';
import { PostHog, type BeforeSendFn } from 'posthog-node';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import * as os from 'os';
import { getSystemErrorMap } from 'util';
import { ErrorThrottle } from './errorThrottle';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { realData, type RealData } from '@main/utils/realData';
import { bundleFile, scrubText } from './telemetryScrub';
import type { DriftReport } from '@main/claudeContract/types';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { bootBucket, countBucket, minutesBucket } from './telemetryBuckets';
import { UsageLedger, type UsageLedgerState } from './usageLedger';
import { installedUpdate, type TelemetryEventName } from './telemetryEvent';

const POSTHOG_KEY = 'phc_zEKzF3cpq9lpt1x3ONeDemYkilhWjC1XgZSGN6AyX01';
const POSTHOG_HOST = 'https://eu.i.posthog.com';
const CONFIG_FILE = 'telemetry.json';
const MAX_STRING_LENGTH = 100;
/** Exception messages and stacks are scrubbed first, then capped here. */
const MAX_EXCEPTION_LENGTH = 2_000;
const MAX_NUMBER = 1_000_000;
/** Dash runs for days; the daily-active check runs this often, not only at launch. */
const DAILY_CHECK_MS = 60 * 60 * 1000;
/** Quit waits this long for queued events (main.ts's safety net is 8 s). */
const SHUTDOWN_TIMEOUT_MS = 3_000;
/** A focused window counts one active minute per tick. */
const ACTIVE_TICK_MS = 60_000;
/** The first usage snapshot waits for the supervisor's listing to fill in the sessions. */
const SNAPSHOT_DELAY_MS = 5 * 60_000;

const ALLOWED_PROPERTIES = new Set([
  'app_version',
  'platform',
  'arch',
  'is_dev',
  'project_count',
  'task_count',
  'date',
  'timezone',
  'session_duration_ms',
  'source',
  'kind',
  'claude_version',
  'field_path',
  'enum_value',
  'duration_bucket',
  'interrupted',
  'resumed',
  'model',
  'permission_mode',
  'extra_flags',
  'effort',
  'provider',
  'verdict',
  'comment_count',
  'ok',
  'mode',
  'outdated_count',
  'error_type',
  'error_code',
  'channel',
  'severity',
  'reason',
  'tool_call_bucket',
  'subagent_used',
  'active_minutes_bucket',
  'open_task_count',
  'live_session_count',
  'peak_busy_sessions',
  'from_version',
  'to_version',
  'stage',
  'command',
  'language_id',
  'memory_bucket',
  'memory_metric',
  'count',
  'boot_duration_bucket',
]);

interface TelemetryConfig {
  instanceId: string;
  enabled: boolean;
  lastActiveDate: string | null;
  /** The day `usage_snapshot` last went (UTC date). */
  lastSnapshotDate?: string | null;
  /** Active minutes and peak busy sessions (UsageLedger), saved as they change. */
  usage?: UsageLedgerState;
  /** The Dash version of the last launch, for `app_update_installed`. */
  lastVersion?: string;
}

/** What main tells telemetry about the app, for the daily usage reports. */
export interface UsageSource {
  /** Open projects, and open tasks in them (archived ones left out). */
  counts(): { projects: number; openTasks: number };
  /** A Dash window has focus. */
  isForeground(): boolean;
}

/** What of posthog-node the service drives. */
type TelemetryClient = Pick<PostHog, 'capture' | 'captureException' | 'shutdown'>;

/** What the service needs outside itself. */
export interface TelemetryServiceDeps {
  /** Builds the PostHog client, once telemetry is on. */
  createClient?: () => TelemetryClient;
  /** Dash's data folder, where `telemetry.json` goes. */
  userData?: () => string;
  /** A packaged build: only one sends unless `TELEMETRY_ENABLED=true`. */
  isPackaged?: () => boolean;
  /** The running Dash's version, on every event and for `app_update_installed`. */
  version?: () => string;
  /** Whether this run is on the installed app's data (`--real-data`). */
  realData?: () => RealData;
}

/**
 * PostHog for main: the client, the opt-out, the allowlists, the daily
 * usage reports and their timers (docs/telemetry.md).
 *
 * @internal exported for its tests; the app uses `telemetryService`.
 */
export class TelemetryService {
  private readonly createClient: () => TelemetryClient;
  private readonly userData: () => string;
  private readonly isPackaged: () => boolean;
  private readonly version: () => string;
  private readonly realData: () => RealData;
  private client: TelemetryClient | null = null;
  private config: TelemetryConfig | null = null;
  private startTime: number = 0;
  private dailyTimer: ReturnType<typeof setInterval> | null = null;
  private activeTimer: ReturnType<typeof setInterval> | null = null;
  private usage = new UsageLedger();
  private usageSource: UsageSource | null = null;
  private liveSessions = 0;
  /** `app_started` waits for the first window (`captureStarted`). */
  private startPending = false;
  /** `captureDaily` keys sent, by day. */
  private readonly dailySent = new Set<string>();
  /** One report per error per minute, 30 an hour in all. */
  private readonly errors = new ErrorThrottle({ windowMs: 60_000, maxPerHour: 30 });

  constructor(deps: TelemetryServiceDeps = {}) {
    this.createClient = deps.createClient ?? createPostHogClient;
    // Read when used: the app's instance is built as this module loads, before electron's app is ready.
    this.userData = deps.userData ?? (() => app.getPath('userData'));
    this.isPackaged = deps.isPackaged ?? (() => app.isPackaged);
    this.version = deps.version ?? (() => app.getVersion());
    this.realData = deps.realData ?? realData;
  }

  initialize(): void {
    try {
      this.startTime = Date.now();
      this.config = this.readConfig();
      this.usage = new UsageLedger(this.config.usage);
      // Kept whether or not telemetry is on, so turning it on later doesn't
      // report every version since as one jump.
      const lastVersion = this.config.lastVersion;
      const version = this.version();
      if (lastVersion !== version) {
        this.config.lastVersion = version;
        this.writeConfig(this.config);
      }

      if (!this.isEnabled()) return;

      this.start();
      this.startPending = true;
      const installed = installedUpdate(lastVersion, version);
      if (installed) this.capture(installed.event, installed.properties);
    } catch {
      // Telemetry must never crash the app
    }
  }

  /** Queue an event; true when it was queued (telemetry on). */
  capture(event: TelemetryEventName, properties?: Record<string, unknown>): boolean {
    try {
      if (!this.client || !this.config || !this.isEnabled()) return false;

      const sanitized = this.sanitizeProperties(properties);
      const baseProps = this.getBaseProperties();

      this.client.capture({
        distinctId: this.config.instanceId,
        event,
        properties: { ...baseProps, ...sanitized },
      });
      return true;
    } catch {
      // Silently swallow
      return false;
    }
  }

  /** An error as PostHog's `$exception`, throttled (`errors`); every string,
   *  stack frames included, is scrubbed by the client's `before_send`. */
  captureException(error: unknown, properties: Record<string, unknown> = {}): boolean {
    try {
      if (!this.client || !this.config || !this.isEnabled()) return false;
      const err = error instanceof Error ? error : new Error(String(error));
      const sent = withoutCommandWords(err);
      const key = `${String(properties.source ?? '')}:${sent.name}:${scrub(sent.message)}`;
      if (!this.errors.allow(key, Date.now())) return false;
      this.client.captureException(sent, this.config.instanceId, {
        ...this.getBaseProperties(),
        ...this.sanitizeProperties(properties),
      });
      return true;
    } catch {
      return false;
    }
  }

  /** `app_started`, once a run, as the first window is ready to show `bootMs`
   *  after the process started; a window reopened from the Dock isn't a launch. */
  captureStarted(bootMs: number): void {
    if (!this.startPending) return;
    this.startPending = false;
    this.capture('app_started', { boot_duration_bucket: bootBucket(bootMs) });
  }

  /** At most once a day per `key` (in memory: a restart may send it again). */
  captureDaily(
    key: string,
    event: TelemetryEventName,
    properties?: Record<string, unknown>,
  ): boolean {
    const dayKey = `${today()}:${key}`;
    if (this.dailySent.has(dayKey)) return false;
    const sent = this.capture(event, properties);
    if (sent) this.dailySent.add(dayKey);
    return sent;
  }

  /** An IPC handler that answered with a failure: its channel and error code, no message. */
  captureIpcFailure(channel: string, errorCode: string): boolean {
    if (!this.errors.allow(`ipc:${channel}:${errorCode}`, Date.now())) return false;
    return this.capture('ipc_failed', { channel, error_code: errorCode });
  }

  /** One Claude Code contract drift, shape only, under its Claude Code
   *  version; sent once per key ever (driftReporter). */
  captureDrift(report: DriftReport): boolean {
    return this.capture('claude_contract_drift', {
      claude_version: report.claudeVersion,
      source: report.source,
      kind: report.kind,
      field_path: report.path,
      ...(report.value ? { enum_value: report.value } : {}),
    });
  }

  /** Main's view of the app for the daily usage reports; the first snapshot
   *  waits until the sessions are known. */
  setUsageSource(source: UsageSource): void {
    this.usageSource = source;
    if (!this.client) return;
    setTimeout(() => this.checkUsageSnapshot(), SNAPSHOT_DELAY_MS).unref?.();
  }

  /** ActivityMonitor's latest counts: live sessions, and the busy ones for the day's peak. */
  noteSessions(counts: { live: number; busy: number }): void {
    try {
      if (!this.client || !this.config) return;
      this.liveSessions = counts.live;
      if (this.usage.noteBusy(counts.busy, today())) this.saveUsage();
    } catch {
      // Telemetry must never crash the app
    }
  }

  async shutdown(): Promise<void> {
    try {
      if (!this.client || !this.config) return;

      if (this.isEnabled()) {
        const duration = Date.now() - this.startTime;
        this.capture('app_session', { session_duration_ms: duration });
        this.capture('app_closed');
      }

      this.stopTimers();
      await this.client.shutdown(SHUTDOWN_TIMEOUT_MS);
      this.client = null;
    } catch {
      // Silently swallow
    }
  }

  /** On unless opted out, and only in the packaged app: a dev folder copied
   *  from the installed one carries `enabled: true`, so a dev or test run sends
   *  nothing unless `TELEMETRY_ENABLED=true`. `TELEMETRY_ENABLED=false` always
   *  wins, and so does `--real-data`: that run holds the installed app's instanceId. */
  isEnabled(): boolean {
    if (process.env.TELEMETRY_ENABLED === 'false' || this.realData() !== 'off') return false;
    if (!this.isPackaged() && process.env.TELEMETRY_ENABLED !== 'true') return false;
    return this.config?.enabled !== false;
  }

  setEnabled(enabled: boolean): void {
    try {
      if (!this.config) this.config = this.readConfig();
      this.config.enabled = enabled;
      this.writeConfig(this.config);

      if (enabled && this.isEnabled()) {
        this.start();
      } else if (!enabled && this.client) {
        this.stopTimers();
        this.client.shutdown().catch(() => {});
        this.client = null;
      }
    } catch {
      // Silently swallow
    }
  }

  getStatus(): { enabled: boolean; envDisabled: boolean; realData: boolean } {
    return {
      enabled: this.config?.enabled !== false,
      envDisabled: process.env.TELEMETRY_ENABLED === 'false',
      realData: this.realData() !== 'off',
    };
  }

  /** The client, the day's daily-active and the timers, once: at launch or as
   *  telemetry is turned on mid-run. */
  private start(): void {
    if (this.client) return;
    this.client = this.createClient();
    this.checkDailyActiveUser();
    this.dailyTimer = setInterval(() => {
      this.checkDailyActiveUser();
      this.checkUsageSnapshot();
    }, DAILY_CHECK_MS);
    this.dailyTimer.unref?.();
    this.activeTimer = setInterval(() => this.tickActive(), ACTIVE_TICK_MS);
    this.activeTimer.unref?.();
  }

  private stopTimers(): void {
    if (this.dailyTimer) clearInterval(this.dailyTimer);
    if (this.activeTimer) clearInterval(this.activeTimer);
    this.dailyTimer = null;
    this.activeTimer = null;
  }

  private getConfigPath(): string {
    return path.join(this.userData(), CONFIG_FILE);
  }

  private readConfig(): TelemetryConfig {
    try {
      const configPath = this.getConfigPath();
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      }
    } catch {
      // Corrupted config — regenerate
    }

    const config: TelemetryConfig = {
      instanceId: crypto.randomUUID(),
      // A dev run (its own Dash-dev folder) sends nothing unless turned on.
      enabled: this.isPackaged(),
      lastActiveDate: null,
    };
    this.writeConfig(config);
    return config;
  }

  /** Atomic: the usage ledger rewrites it every active minute, and a torn file would mint a new instanceId. */
  private writeConfig(config: TelemetryConfig): void {
    // A dev run on the installed app's data leaves its ledger and lastVersion alone.
    if (this.realData() !== 'off') return;
    try {
      writeFileAtomic(this.getConfigPath(), JSON.stringify(config, null, 2));
    } catch {
      // Best effort
    }
  }

  private getBaseProperties(): Record<string, unknown> {
    return {
      app_version: this.version(),
      platform: process.platform,
      arch: os.arch(),
      is_dev: process.argv.includes('--dev'),
      // The installed Claude Code (`M.m.p`), for the version mix.
      claude_version: claudeVersionFor(),
    };
  }

  private sanitizeProperties(props?: Record<string, unknown>): Record<string, unknown> {
    if (!props) return {};

    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (!ALLOWED_PROPERTIES.has(key)) continue;

      if (typeof value === 'string') {
        result[key] = value.slice(0, MAX_STRING_LENGTH);
      } else if (typeof value === 'number') {
        result[key] = Math.min(Math.max(value, 0), MAX_NUMBER);
      } else if (typeof value === 'boolean') {
        result[key] = value;
      }
      // Objects and other types are dropped
    }
    return result;
  }

  /** The first check of a day. `active_minutes_bucket` is the last closed
   *  day's, read from the saved ledger, so a day that ended in a crash counts. */
  private checkDailyActiveUser(): void {
    if (!this.config) return;
    const date = today();
    if (this.config.lastActiveDate === date) return;

    this.config.lastActiveDate = date;
    this.usage.rollTo(date);
    this.saveUsage();

    const closed = this.usage.finished;
    this.capture('daily_active_user', {
      date,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(closed ? { active_minutes_bucket: minutesBucket(closed.activeMinutes) } : {}),
    });
  }

  /** At most once a day: what Dash holds now and the last closed day's peak of busy sessions. */
  private checkUsageSnapshot(): void {
    try {
      if (!this.config || !this.usageSource) return;
      const date = today();
      if (this.config.lastSnapshotDate === date) return;
      const { projects, openTasks } = this.usageSource.counts();
      const closed = this.usage.finished;
      const sent = this.capture('usage_snapshot', {
        project_count: countBucket(projects),
        open_task_count: countBucket(openTasks),
        live_session_count: countBucket(this.liveSessions),
        ...(closed ? { peak_busy_sessions: countBucket(closed.peakBusy) } : {}),
      });
      if (!sent) return;
      this.config.lastSnapshotDate = date;
      this.usage.clearFinished();
      this.saveUsage();
    } catch {
      // Telemetry must never crash the app
    }
  }

  private tickActive(): void {
    try {
      if (!this.config || !this.usageSource?.isForeground()) return;
      this.usage.addActiveMinute(today());
      this.saveUsage();
    } catch {
      // Telemetry must never crash the app
    }
  }

  private saveUsage(): void {
    if (!this.config) return;
    this.config.usage = this.usage.toJSON();
    this.writeConfig(this.config);
  }
}

/** Today as `YYYY-MM-DD`, UTC (the date `daily_active_user` has always used). */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function createPostHogClient(): PostHog {
  return new PostHog(POSTHOG_KEY, {
    host: POSTHOG_HOST,
    flushAt: 10,
    flushInterval: 30_000,
    before_send: exceptionScrubber(app.getAppPath()),
  });
}

const ERROR_CODES = new Set([...getSystemErrorMap().values()].map(([name]) => name));

const scrub = (s: string) =>
  scrubText(s, { home: os.homedir(), errorCodes: ERROR_CODES }).slice(0, MAX_EXCEPTION_LENGTH);

/** The errors whose message holds a program's own words, in which `scrubText`
 *  can't tell a branch or repository name. */
const COMMAND_ERRORS = new Set(['CommandError', 'RemoteError', 'MissingCommitError']);

/**
 * `error` as it is sent: itself, or, where it or a cause is one of
 * `COMMAND_ERRORS`, a copy without those words. The stack opens with the
 * message, and posthog-node reads any line of it that looks like a frame as
 * one (a crashed hook's stack, or just "… at <name>"), so there it is cut too.
 */
function withoutCommandWords(error: Error): Error {
  const { cause } = error as { cause?: unknown };
  const sentCause = cause instanceof Error ? withoutCommandWords(cause) : cause;
  const withheld = COMMAND_ERRORS.has(error.name);
  if (!withheld && sentCause === cause) return error;
  const copy = new Error(withheld ? 'Command failed' : error.message);
  copy.name = error.name;
  copy.stack = withheld ? stackAfterMessage(error) : error.stack;
  return Object.assign(copy, { cause: sentCause });
}

/** The frames of `error`'s stack; '' when its message isn't there to tell them from. */
function stackAfterMessage({ stack = '', message }: Error): string {
  const header = `: ${message}`;
  const at = stack.indexOf(header);
  return at < 0 ? '' : stack.slice(at + header.length);
}

/**
 * Every string in an `$exception` event (message, properties) scrubbed of user
 * data, a cause's too (`$exception_list` holds the error, then its causes), and
 * only the frames in Dash's code, run from `appRoot`, or Node's, each rebuilt
 * (`ownFrame`).
 */
export const exceptionScrubber =
  (appRoot: string): BeforeSendFn =>
  (event) => {
    if (event.event !== '$exception' || !event.properties) return event;
    const { $exception_list: list, ...rest } = event.properties as Record<string, unknown>;
    const properties = scrubDeep(rest, 0) as Record<string, unknown>;
    if (Array.isArray(list)) {
      properties.$exception_list = list.map((e: SentException) => scrubException(e, appRoot));
    }
    return { ...event, properties };
  };

/** What Dash sends of a frame posthog-node parsed. */
interface Frame {
  platform?: string;
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
}

interface SentException {
  stacktrace?: { type?: string; frames?: Frame[] };
}

function scrubException({ stacktrace, ...words }: SentException, appRoot: string): SentException {
  const scrubbed = scrubDeep(words, 0) as SentException;
  if (!stacktrace?.frames) return scrubbed;
  const frames = stacktrace.frames.flatMap((frame) => ownFrame(frame, appRoot) ?? []);
  return { ...scrubbed, stacktrace: { type: stacktrace.type, frames } };
}

/**
 * A frame of Dash's code or of Node's, built from the fields named here alone;
 * null for any other. posthog-node writes a file's folders in forms no path
 * rule sees: relative to the working directory in `filename`, as dotted words
 * in `module`. It also attaches the source around each frame whose file it can
 * read, the person's included.
 */
function ownFrame(frame: Frame, appRoot: string): Frame | null {
  const filename = ownFile(frame.filename ?? '', appRoot);
  if (!filename) return null;
  const { platform, lineno, colno, in_app, context_line, pre_context, post_context } = frame;
  const source = scrubDeep({ context_line, pre_context, post_context }, 0) as Partial<Frame>;
  return { platform, filename, function: functionName(frame), lineno, colno, in_app, ...source };
}

/** A frame's function, or posthog-node's `?` for none: it reads a file's path up
 *  to a ` (` in it (`C:\Program Files (x86)\…`) as the function's name. */
function functionName({ function: name = '?' }: Frame): string {
  return /[\\/]/.test(name) ? '?' : scrub(name);
}

/**
 * A frame's file as it is sent when it is in Dash's packaged bundle, one of
 * Node's and Electron's own, or main's in a dev run: in the checkout's build and
 * dependencies (not all of the checkout, as its task worktrees are in it). Null
 * for any other, a dev run's renderer frames included: Vite serves those, so
 * they name an address and no file in the checkout.
 */
function ownFile(filename: string, appRoot: string): string | null {
  if (/^node:[\w./-]+$/.test(filename)) return filename;
  const bundled = bundleFile(filename);
  if (bundled) return bundled;
  // posthog-node makes a frame's path relative to the working directory.
  const inRoot = path.relative(appRoot, path.resolve(filename)).replace(/\\/g, '/');
  return /^(dist|node_modules)\//.test(inRoot) ? `app:/${inRoot}` : null;
}

function scrubDeep(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return scrub(value);
  if (depth > 8 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrubDeep(v, depth + 1)]),
  );
}

export const telemetryService = new TelemetryService();
