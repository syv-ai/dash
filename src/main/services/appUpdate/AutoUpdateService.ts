import { autoUpdater, type AppUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater';
import { app, powerMonitor } from 'electron';
import { broadcast } from '@main/utils/broadcast';
import { IpcError } from '@main/utils/errors';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { AutoUpdateStatus } from '@shared/autoUpdate';
import { initialStatus, reduce, shouldCheck, type UpdateEvent } from './autoUpdateState';
import { UpdateTelemetry } from './autoUpdateTelemetry';
import type { TelemetryEvent } from '@main/services/telemetry';
import { telemetryService } from '@main/services/telemetry';

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
const INITIAL_DELAY_MS = 10 * 1000; // 10 seconds
const LOG_MAX_BYTES = 512 * 1024;

/** Append one line to `<dir>/updater.log`, trimming it when it grows. */
function writeLog(dir: string, level: string, message: string): void {
  try {
    const path = join(dir, 'updater.log');
    mkdirSync(dir, { recursive: true });
    if (existsSync(path) && statSync(path).size > LOG_MAX_BYTES) {
      // Keep the tail: a support case cares about what happened most recently.
      const kept = readFileSync(path, 'utf-8').slice(-LOG_MAX_BYTES / 2);
      writeFileSync(path, kept, 'utf-8');
    }
    appendFileSync(path, `${new Date().toISOString()} [${level}] ${message}\n`, 'utf-8');
  } catch {
    // Logging must never take the updater down.
  }
}

/** Listens for a wake (a window's focus, the machine's resume); returns its removal. */
export type WakeSubscription = (listener: () => void) => () => void;

/** electron's: a window's focus, and the machine's resume where powerMonitor is up. */
const electronWakes: WakeSubscription = (listener) => {
  app.on('browser-window-focus', listener);
  let resume = false;
  try {
    powerMonitor.on('resume', listener);
    resume = true;
  } catch {
    // powerMonitor is unavailable before app ready.
  }
  return () => {
    app.removeListener('browser-window-focus', listener);
    if (resume) powerMonitor.removeListener('resume', listener);
  };
};

/** What of electron-updater the service drives. */
export type Updater = Pick<
  AppUpdater,
  | 'on'
  | 'removeAllListeners'
  | 'checkForUpdates'
  | 'quitAndInstall'
  | 'autoDownload'
  | 'autoInstallOnAppQuit'
  | 'logger'
>;

/** What the service needs outside itself. */
export interface AutoUpdateServiceDeps {
  /** The updater, asked for when first used: reading electron-updater's
   *  `autoUpdater` builds the platform's updater, which a dev run never needs. */
  updater?: () => Updater;
  /** Tells the renderer the whole status. */
  notify?: (status: AutoUpdateStatus) => void;
  /** Reports an update event (docs/telemetry.md). */
  capture?: (event: TelemetryEvent) => void;
  /** Dash's data folder, where the preference and the updater's log go. */
  userData?: () => string;
  /** The running Dash's version, the one an update is reported from. */
  version?: () => string;
  /** What starts a check between the timer's. */
  wakes?: WakeSubscription;
}

/**
 * electron-updater for Dash: updates download on their own and install on
 * quit; the renderer gets the whole status on one channel (#173).
 *
 * @internal exported for its tests; the app uses `autoUpdateService`.
 */
export class AutoUpdateService {
  private readonly updaterOf: () => Updater;
  private readonly notify: NonNullable<AutoUpdateServiceDeps['notify']>;
  private readonly capture: NonNullable<AutoUpdateServiceDeps['capture']>;
  private readonly userData: () => string;
  private readonly version: () => string;
  private readonly wakes: WakeSubscription;
  private checkInterval: ReturnType<typeof setInterval> | null = null;
  private initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private status: AutoUpdateStatus = initialStatus(false);
  private stopWakes: (() => void) | null = null;
  private telemetry: UpdateTelemetry | null = null;
  private loggedError: unknown = null;

  constructor(deps: AutoUpdateServiceDeps = {}) {
    this.updaterOf = deps.updater ?? (() => autoUpdater);
    this.notify = deps.notify ?? ((status) => broadcast('autoUpdate:status', status));
    this.capture =
      deps.capture ?? ((event) => telemetryService.capture(event.event, event.properties));
    // Read when used, as the updater is: the app's instance is built as this module loads.
    this.userData = deps.userData ?? (() => app.getPath('userData'));
    this.version = deps.version ?? (() => app.getVersion());
    this.wakes = deps.wakes ?? electronWakes;
  }

  private get preferencePath(): string {
    return join(this.userData(), 'update-preferences.json');
  }

  private readonly log = (level: string, message: string): void =>
    writeLog(join(this.userData(), 'logs'), level, message);

  private readonly fileLogger = {
    info: (m: unknown) => this.log('info', String(m)),
    warn: (m: unknown) => this.log('warn', String(m)),
    error: (m: unknown) => this.log('error', String(m)),
    debug: (_m: unknown) => {
      // Dropped: electron-updater's debug stream is far too chatty for a log
      // the user may be asked to send us.
    },
  };

  private get updater(): Updater {
    return this.updaterOf();
  }

  readPreference(): boolean {
    try {
      const path = this.preferencePath;
      if (!existsSync(path)) return true;
      const raw = JSON.parse(readFileSync(path, 'utf-8'));
      return raw?.autoUpdateEnabled !== false;
    } catch {
      return true;
    }
  }

  writePreference(enabled: boolean): void {
    try {
      writeFileSync(
        this.preferencePath,
        JSON.stringify({ autoUpdateEnabled: enabled }, null, 2),
        'utf-8',
      );
    } catch (err) {
      console.error('[AutoUpdate] Failed to persist preference:', err);
    }
  }

  initialize(): void {
    const updater = this.updater;
    updater.removeAllListeners();
    this.clearTimers();

    this.status = initialStatus(true);
    this.telemetry = new UpdateTelemetry(this.version());

    // A restart loses no work: sessions live under Claude Code's supervisor.
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.logger = this.fileLogger;

    updater.on('update-available', (info: UpdateInfo) => {
      this.log('info', `update available: ${info.version}`);
      this.send(this.telemetry?.available(info.version));
      this.apply({
        type: 'available',
        version: info.version,
        releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : null,
      });
    });

    updater.on('update-not-available', () => {
      this.apply({ type: 'not-available' });
    });

    updater.on('download-progress', (progress: ProgressInfo) => {
      this.apply({ type: 'progress', percent: progress.percent });
    });

    updater.on('update-downloaded', () => {
      this.log('info', `update downloaded: ${this.status.availableVersion ?? 'unknown'}`);
      this.send(this.telemetry?.downloaded(this.status.availableVersion));
      this.apply({ type: 'downloaded' });
    });

    updater.on('error', (err: Error) => {
      this.fail(err);
    });

    if (this.readPreference()) this.startTimers();
    this.publish();
  }

  getStatus(): AutoUpdateStatus {
    return this.status;
  }

  setEnabled(enabled: boolean): void {
    this.writePreference(enabled);
    // Uninitialized, it is only persisted: the next packaged launch picks it up.
    if (!this.status.initialized) return;
    if (enabled) {
      this.startTimers();
    } else {
      this.clearTimers();
      this.stopListening();
    }
  }

  async checkForUpdates(opts: { source?: 'user' | 'background' } = {}): Promise<void> {
    this.requireInitialized();
    const source = opts.source ?? 'user';
    // Not an error: there is already an update in hand, or we checked a
    // moment ago. The renderer re-reads the status either way.
    if (!shouldCheck(this.status, source, Date.now())) return;
    this.apply({ type: 'check-started' });
    try {
      await this.updater.checkForUpdates();
    } catch (err) {
      // `error` usually fires too, but not for every rejection. An IpcError, as
      // fail() has reported it already and the IPC layer would report it again.
      throw new IpcError(this.fail(err), 'UNKNOWN');
    }
  }

  quitAndInstall(): void {
    this.requireInitialized();
    if (this.status.state !== 'ready') {
      throw new IpcError('No update ready to install', 'UNAVAILABLE');
    }
    try {
      // No confirmation dialog: "Restart to update" is the confirmation.
      this.log('info', `installing ${this.status.availableVersion ?? 'update'} and restarting`);
      this.updater.quitAndInstall();
    } catch (err) {
      // Reported by fail(), as above.
      throw new IpcError(this.fail(err), 'UNKNOWN');
    }
  }

  /** Stop the checks and drop every listener (quit). */
  dispose(): void {
    this.clearTimers();
    this.stopListening();
    // Reading the updater builds electron-updater's platform updater: one
    // never initialized (a dev run, Windows) has no listeners to drop.
    if (this.status.initialized) this.updater.removeAllListeners();
    this.status = initialStatus(false);
  }

  /** Fold an updater event into the status and push the result to the renderer. */
  private apply(event: UpdateEvent): void {
    this.status = reduce(this.status, event, Date.now());
    this.publish();
  }

  /**
   * An update failure: logged whole and reported (docs/telemetry.md) in the
   * state it happened in, then folded in by its first line, which is
   * returned: electron-updater's message for a failed request goes on with
   * every response header, and sometimes a stack.
   */
  private fail(err: unknown): string {
    const full = (err instanceof Error && err.message) || String(err);
    // Most failures are both emitted and rejected with: one entry each.
    if (err !== this.loggedError) this.log('error', `during ${this.status.state}: ${full}`);
    this.loggedError = err;
    const message =
      full
        .split('\n')
        .find((line) => line.trim())
        ?.trim() ?? full;
    this.send(this.telemetry?.failed(this.status.state, err, this.status.availableVersion));
    this.apply({ type: 'error', message });
    return message;
  }

  private send(event: TelemetryEvent | null | undefined): void {
    if (event) this.capture(event);
  }

  private publish(): void {
    this.notify(this.status);
  }

  /** Refuse the call in a build without the updater (dev, unpackaged, Windows). */
  private requireInitialized(): void {
    if (!this.status.initialized) {
      throw new IpcError('Auto-update not available in this build', 'UNAVAILABLE');
    }
  }

  private clearTimers(): void {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    if (this.initialCheckTimer) {
      clearTimeout(this.initialCheckTimer);
      this.initialCheckTimer = null;
    }
  }

  // A field, not a method: the listeners it is added as must be removed as the same function.
  private readonly onWake = (): void => {
    // A failure is already in the status (fail()); a background check has no one to answer.
    this.checkForUpdates({ source: 'background' }).catch(() => {});
  };

  private startTimers(): void {
    this.clearTimers();
    this.initialCheckTimer = setTimeout(() => {
      this.initialCheckTimer = null;
      this.onWake();
    }, INITIAL_DELAY_MS);
    this.checkInterval = setInterval(this.onWake, CHECK_INTERVAL_MS);

    // A laptop that was shut for a week should notice on the way back, not four
    // hours later. Both are cheap: shouldCheck() holds them to the cooldown.
    this.stopWakes ??= this.wakes(this.onWake);
  }

  private stopListening(): void {
    this.stopWakes?.();
    this.stopWakes = null;
  }
}

export const autoUpdateService = new AutoUpdateService();
