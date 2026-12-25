import { app } from 'electron';
import { PostHog } from 'posthog-node';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import * as os from 'os';
import { ErrorThrottle } from './errorThrottle';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { realData, type RealData } from '@main/utils/realData';
import {
  beforeSend,
  reportValue,
  sentError,
  sourceName,
  type ExceptionContext,
} from './exceptionReport';
import { caught } from '@shared/caught';
import { errorParts, type ErrorParts } from '@shared/telemetry';
import type { DriftReport } from '@main/claudeContract/types';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { bootBucket, countBucket, minutesBucket } from './telemetryBuckets';
import { UsageLedger, type UsageLedgerState } from './usageLedger';
import { ALLOWED_PROPERTIES, installedUpdate, type TelemetryEventName } from './telemetryEvent';

const POSTHOG_KEY = 'phc_zEKzF3cpq9lpt1x3ONeDemYkilhWjC1XgZSGN6AyX01';
const POSTHOG_HOST = 'https://eu.i.posthog.com';
const CONFIG_FILE = 'telemetry.json';
const MAX_STRING_LENGTH = 100;
const MAX_NUMBER = 1_000_000;
/** Dash runs for days; the daily-active check runs this often, not only at launch. */
const DAILY_CHECK_MS = 60 * 60 * 1000;
/** Quit waits this long for queued events (main.ts's safety net is 8 s). */
const SHUTDOWN_TIMEOUT_MS = 3_000;
/** A focused window counts one active minute per tick. */
const ACTIVE_TICK_MS = 60_000;
/** The first usage snapshot waits for the supervisor's listing to fill in the sessions. */
const SNAPSHOT_DELAY_MS = 5 * 60_000;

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
  /** How far the last run came: only one whose quit steps all ended is `clean`. */
  run?: 'running' | 'quitting' | 'clean';
}

/** What main tells telemetry about the app, for the daily usage reports. */
export interface UsageSource {
  /** Open projects, and open tasks in them (archived ones left out). */
  counts(): { projects: number; openTasks: number };
  /** A Dash window has focus. */
  isForeground(): boolean;
}

/** What of posthog-node the service drives. */
type TelemetryClient = Pick<PostHog, 'capture' | 'captureException' | 'flush' | 'shutdown'>;

/** What the service needs outside itself. */
export interface TelemetryServiceDeps {
  /** Builds the PostHog client that sends to `host`, once telemetry is on. */
  createClient?: (host: string) => TelemetryClient;
  /** Dash's data folder, where `telemetry.json` goes. */
  userData?: () => string;
  /** A packaged build: the only one that sends to PostHog (`sendHost`). */
  isPackaged?: () => boolean;
  /** The running Dash's version, on every event and for `app_update_installed`. */
  version?: () => string;
  /** Whether this run is on the installed app's data (`--real-data`). */
  realData?: () => RealData;
}

/** What tells one fault from another: all the frames, as the top one can be a
 *  dependency's, and the causes, as many faults are wrapped in one place. */
const faultLines = ({ name, code = '', frames, cause }: ErrorParts): string[] => [
  `${name} ${code}`,
  ...frames,
  ...(cause ? faultLines(cause) : []),
];

/** Telemetry that failed is only logged: `caught` would report it here, and fail again. */
const unsent = (err: unknown): void => console.info('[telemetry] not sent:', err);

/**
 * PostHog for main: the client, the opt-out, the allowlists, the daily
 * usage reports and their timers (docs/telemetry.md).
 *
 * @internal exported for its tests; the app uses `telemetryService`.
 */
export class TelemetryService {
  private readonly createClient: (host: string) => TelemetryClient;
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
  /** One report per error an hour, 30 in all: with no message in it, a repeat says nothing new. */
  private readonly exceptions = new ErrorThrottle({ windowMs: 60 * 60_000, maxPerHour: 30 });
  /** Apart from `exceptions`, so calls that are refused don't use up the faults' hour. */
  private readonly ipcFailures = new ErrorThrottle({ windowMs: 60_000, maxPerHour: 30 });
  /** The errors reported already: one caught, then rethrown, comes by twice. */
  private readonly reported = new WeakSet<object>();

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
      const { lastVersion, run: lastRun } = this.config;
      const version = this.version();
      this.config.lastVersion = version;
      this.markRun('running');

      if (!this.isEnabled()) return;

      this.start();
      this.startPending = true;
      const installed = installedUpdate(lastVersion, version);
      if (installed) this.capture(installed.event, installed.properties);
      if (lastRun && lastRun !== 'clean') {
        const from = lastVersion ? { from_version: lastVersion } : {};
        this.capture('app_ended_uncleanly', { phase: lastRun, ...from });
      }
    } catch (err) {
      // Telemetry must never crash the app
      caught('telemetry.initialize', err);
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
    } catch (err) {
      unsent(err);
      return false;
    }
  }

  /** An error as PostHog's `$exception`, once per error object: only what
   *  `errorParts` takes from it is sent, never its message. */
  captureException(error: unknown, context: ExceptionContext): boolean {
    try {
      if (typeof error === 'object' && error !== null) {
        if (this.reported.has(error)) return false;
        if (this.client) this.reported.add(error);
      }
      return this.captureReport(errorParts(error), context);
    } catch (err) {
      unsent(err);
      return false;
    }
  }

  /** The parts of an error (the renderer sends its own so) as PostHog's `$exception`, throttled. */
  captureReport(parts: ErrorParts, context: ExceptionContext): boolean {
    try {
      if (!this.client || !this.config || !this.isEnabled()) return false;
      const { channel, severity } = context;
      const named = { source: sourceName(context.source), channel, severity };
      const value = reportValue(named, parts.code);
      const key = [value, ...faultLines(parts)].join('\n');
      if (!this.exceptions.allow(key, Date.now())) return false;
      this.client.captureException(sentError(parts, value), this.config.instanceId, {
        ...this.getBaseProperties(),
        ...this.sanitizeProperties({ ...named, error_code: parts.code }),
      });
      return true;
    } catch (err) {
      unsent(err);
      return false;
    }
  }

  /**
   * An error no catch took, sent at once: Dash may not last the half minute the
   * queue waits, and one that kept main.ts from loading leaves no quit step to
   * flush it.
   */
  captureUncaught(error: unknown, source: string): void {
    if (!this.captureException(error, { source, severity: 'error' })) return;
    this.client?.flush().catch(unsent);
  }

  /** A process of Dash's that ended without an error, by Electron's own words for it. */
  captureProcessGone(kind: string, reason: string): boolean {
    if (!this.exceptions.allow(`process:${kind}:${reason}`, Date.now())) return false;
    return this.capture('process_gone', { kind, reason });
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
    if (!this.ipcFailures.allow(`${channel}:${errorCode}`, Date.now())) return false;
    return this.capture('ipc_failed', { channel, error_code: errorCode });
  }

  /** One Claude Code contract drift, shape only, under its Claude Code
   *  version; sent once per key ever (driftReporter). Without its `value`, which
   *  can be a word the person wrote (a memory's type) or their company's (a model). */
  captureDrift(report: DriftReport): boolean {
    return this.capture('claude_contract_drift', {
      claude_version: report.claudeVersion,
      source: report.source,
      kind: report.kind,
      field_path: report.path,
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
    } catch (err) {
      // Telemetry must never crash the app
      caught('telemetry.noteSessions', err);
    }
  }

  /** A quit began. Written at once, so the next launch can tell one that never
   *  ended. Only from `running`: Electron says it again as a quit goes through. */
  noteQuitting(): void {
    if (this.config?.run === 'running') this.markRun('quitting');
  }

  /** The system is ending Dash with the person's session: no quit follows, and
   *  none failed. What is queued goes out if there is still time. */
  noteSessionEnd(): void {
    this.markRun('clean');
    this.client?.flush().catch(unsent);
  }

  /** Whether Dash is on its way out, and ends its own processes. */
  isEnding(): boolean {
    return this.config?.run !== 'running';
  }

  /** The last quit step: what is queued goes out, and the run ends `clean`. */
  async shutdown(): Promise<void> {
    await this.flushAndClose();
    this.markRun('clean');
  }

  private async flushAndClose(): Promise<void> {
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
    } catch (err) {
      unsent(err);
    }
  }

  /** On unless opted out, where there is a host to send to (`sendHost`).
   *  `TELEMETRY_ENABLED=false` always wins, and so does `--real-data`: that run
   *  holds the installed app's instanceId. */
  isEnabled(): boolean {
    if (process.env.TELEMETRY_ENABLED === 'false' || this.realData() !== 'off') return false;
    return this.sendHost() !== null && this.config?.enabled !== false;
  }

  /**
   * Where this run may send: PostHog for the packaged app alone. A dev run (a
   * data folder copied from the installed one says `enabled: true`) sends
   * nothing, or with `TELEMETRY_ENABLED=true` to the host `TELEMETRY_HOST`
   * names, so that trying telemetry out can't reach the real project by mistake.
   */
  private sendHost(): string | null {
    if (this.isPackaged()) return POSTHOG_HOST;
    return (process.env.TELEMETRY_ENABLED === 'true' && process.env.TELEMETRY_HOST) || null;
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
        this.client.shutdown().catch(unsent);
        this.client = null;
      }
    } catch (err) {
      caught('telemetry.setEnabled', err);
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
    const host = this.sendHost();
    if (this.client || !host) return;
    this.client = this.createClient(host);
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

  /** Kept whether or not telemetry is on, as the version is. */
  private markRun(run: NonNullable<TelemetryConfig['run']>): void {
    if (!this.config) return;
    this.config.run = run;
    this.writeConfig(this.config);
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
    } catch (err) {
      // Corrupted config — regenerate
      caught('telemetry.readConfig', err);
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
    } catch (err) {
      // Telemetry must never crash the app
      caught('telemetry.usageSnapshot', err);
    }
  }

  private tickActive(): void {
    try {
      if (!this.config || !this.usageSource?.isForeground()) return;
      this.usage.addActiveMinute(today());
      this.saveUsage();
    } catch (err) {
      // Telemetry must never crash the app
      caught('telemetry.activeMinute', err);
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

function createPostHogClient(host: string): PostHog {
  return new PostHog(POSTHOG_KEY, {
    host,
    flushAt: 10,
    flushInterval: 30_000,
    before_send: beforeSend(app.getAppPath()),
  });
}

export const telemetryService = new TelemetryService();
