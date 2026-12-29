import {
  autoUpdater,
  type AppUpdater,
  type ProgressInfo,
  type UpdateCheckResult,
  type UpdateInfo,
} from 'electron-updater';
import { app, autoUpdater as squirrel, powerMonitor } from 'electron';
import { broadcast } from '@main/utils/broadcast';
import { IpcError } from '@main/utils/errors';
import { realData } from '@main/utils/realData';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { caught } from '@shared/caught';
import type { AutoUpdateStatus } from '@shared/autoUpdate';
import { initialStatus, reduce, releaseOf, shouldCheck, type UpdateEvent } from './autoUpdateState';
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
  } catch (err) {
    // Logging must never take the updater down.
    caught('appUpdate.log', err);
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
  } catch (err) {
    // powerMonitor is unavailable before app ready.
    caught('appUpdate.onResume', err);
  }
  return () => {
    app.removeListener('browser-window-focus', listener);
    if (resume) powerMonitor.removeListener('resume', listener);
  };
};

/** Listens for Squirrel.Mac having an update ready to install; returns its removal. */
export type SquirrelStaged = (listener: () => void) => () => void;

/** electron's own updater, which electron-updater hands each macOS download. */
const electronSquirrelStaged: SquirrelStaged = (listener) => {
  squirrel.on('update-downloaded', listener);
  return () => squirrel.removeListener('update-downloaded', listener);
};

/** Ends one download. electron-updater makes one per check and exports no class to make another. */
type Cancellation = NonNullable<UpdateCheckResult['cancellationToken']>;

/** What of electron-updater the service drives. */
export type Updater = Pick<
  AppUpdater,
  | 'on'
  | 'removeAllListeners'
  | 'checkForUpdates'
  | 'downloadUpdate'
  | 'quitAndInstall'
  | 'autoDownload'
  | 'fullChangelog'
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
  /** Squirrel.Mac's word that an update can be installed; null where
   *  electron-updater installs the file it downloaded itself (Linux). */
  squirrelStaged?: SquirrelStaged | null;
}

/**
 * electron-updater for Dash: the newest release downloads on its own and
 * installs on quit; the renderer gets the whole status on one channel.
 *
 * What a newer release does to one already downloaded differs. On macOS the
 * older one stays in Squirrel.Mac until the newer is handed over, and
 * Squirrel then deletes it before it takes the new one. Elsewhere
 * electron-updater deletes the older file as the new download starts.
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
  private readonly squirrelStaged: SquirrelStaged | null;
  private stopSquirrel: (() => void) | null = null;
  private checkInterval: ReturnType<typeof setInterval> | null = null;
  private initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private status: AutoUpdateStatus = initialStatus(false);
  private stopWakes: (() => void) | null = null;
  private telemetry: UpdateTelemetry | null = null;
  private lastFailure: unknown = null;
  private checkSource: 'user' | 'background' = 'background';
  /** A check found a release to download: it starts as the check resolves, with its cancellation. */
  private downloadDue = false;
  private cancellation: Cancellation | null = null;
  /** From a restart into an update until the next check: a failure then is the install's. */
  private installing = false;

  constructor(deps: AutoUpdateServiceDeps = {}) {
    this.updaterOf = deps.updater ?? (() => autoUpdater);
    this.notify = deps.notify ?? ((status) => broadcast('autoUpdate:status', status));
    this.capture =
      deps.capture ?? ((event) => telemetryService.capture(event.event, event.properties));
    // Read when used, as the updater is: the app's instance is built as this module loads.
    this.userData = deps.userData ?? (() => app.getPath('userData'));
    this.version = deps.version ?? (() => app.getVersion());
    this.wakes = deps.wakes ?? electronWakes;
    this.squirrelStaged =
      deps.squirrelStaged !== undefined
        ? deps.squirrelStaged
        : process.platform === 'darwin'
          ? electronSquirrelStaged
          : null;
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
    } catch (err) {
      caught('appUpdate.readPreference', err);
      return true;
    }
  }

  /** Not in a dev run on the installed app's data: the file is that app's. */
  writePreference(enabled: boolean): void {
    if (realData() !== 'off') return;
    try {
      writeFileSync(
        this.preferencePath,
        JSON.stringify({ autoUpdateEnabled: enabled }, null, 2),
        'utf-8',
      );
    } catch (err) {
      caught('appUpdate.writePreference', err, 'the preference was not saved');
    }
  }

  initialize(): void {
    const updater = this.updater;
    updater.removeAllListeners();
    this.stopSquirrel?.();
    this.clearTimers();

    this.status = initialStatus(true);
    this.telemetry = new UpdateTelemetry(this.version());

    // A restart loses no work: sessions live under Claude Code's supervisor.
    updater.autoInstallOnAppQuit = true;
    // The service starts each download: electron-updater's own would fetch and
    // stage the same update again on every check that finds it.
    updater.autoDownload = false;
    // Names the releases a jump takes in, from the feed each check reads anyway.
    updater.fullChangelog = true;
    updater.logger = this.fileLogger;

    updater.on('update-available', (info: UpdateInfo) => {
      // A check still running as the person restarts must not start a download.
      if (this.installing) return;
      this.log('info', `update available: ${info.version}`);
      this.send(this.telemetry?.available(info.version));
      const wasDownloading = this.status.state === 'downloading';
      this.apply({
        type: 'available',
        release: releaseOf(info),
        keepsInstallable: this.squirrelStaged !== null,
        asked: this.checkSource === 'user',
      });
      if (!wasDownloading && this.status.state === 'downloading') this.downloadDue = true;
    });

    updater.on('update-not-available', () => {
      this.apply({ type: 'not-available' });
    });

    updater.on('download-progress', (progress: ProgressInfo) => {
      this.apply({ type: 'progress', percent: progress.percent });
    });

    updater.on('update-downloaded', () => {
      // On macOS this comes before Squirrel has taken the update, and a restart
      // then would install nothing: ready is Squirrel's word.
      if (this.squirrelStaged) this.apply({ type: 'staging' });
      else this.downloaded();
    });
    this.stopSquirrel = this.squirrelStaged?.(() => this.downloaded()) ?? null;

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
    // Not an error: a check or download is running, or we checked a moment ago.
    // The renderer re-reads the status either way.
    if (!shouldCheck(this.status, source, Date.now())) {
      // The check under way answers this ask too: it may stage what Squirrel refused.
      if (source === 'user' && this.status.checkStartedAt !== null) this.checkSource = 'user';
      return;
    }
    this.lastFailure = null;
    this.installing = false;
    this.checkSource = source;
    this.apply({ type: 'check-started' });
    try {
      const result = await this.updater.checkForUpdates();
      if (this.downloadDue) this.download(result?.cancellationToken);
    } catch (err) {
      // `error` usually fires too, but not for every rejection. An IpcError, as
      // fail() has reported it already and the IPC layer would report it again.
      throw new IpcError(this.fail(err), 'UNKNOWN');
    }
  }

  quitAndInstall(): void {
    this.requireInitialized();
    const { installable } = this.status;
    if (!installable) {
      throw new IpcError('No update ready to install', 'UNAVAILABLE');
    }
    try {
      // No confirmation dialog: "Restart to update" is the confirmation.
      this.log('info', `installing ${installable.version} and restarting`);
      this.installing = true;
      this.cancelDownload();
      this.apply({ type: 'download-cancelled' });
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
    this.stopSquirrel?.();
    this.stopSquirrel = null;
    // Reading the updater builds electron-updater's platform updater: one
    // never initialized (a dev run, Windows) has no listeners to drop.
    if (this.status.initialized) {
      this.cancelDownload();
      this.updater.removeAllListeners();
    }
    this.status = initialStatus(false);
  }

  private download(cancellation: Cancellation | undefined): void {
    this.downloadDue = false;
    this.cancellation = cancellation ?? null;
    // Without Squirrel, electron-updater deletes an older downloaded file now
    // but still installs from its path on quit, and its AppImage install
    // deletes the running app before it finds the file gone.
    this.updater.autoInstallOnAppQuit = this.squirrelStaged !== null;
    // A failure is already in the status: electron-updater emits it as `error` too.
    void Promise.allSettled([this.updater.downloadUpdate(cancellation)]);
  }

  /**
   * Stop a download as Dash quits: on macOS one that finished then would have
   * Squirrel delete the older update it is about to install. Past the download
   * itself there is nothing left to cancel, but electron-updater hands a file
   * to Squirrel only while `autoInstallOnAppQuit` is on. Squirrel installs what
   * it already holds either way; elsewhere the flag is what installs on quit.
   */
  private cancelDownload(): void {
    this.downloadDue = false;
    this.cancellation?.cancel();
    this.cancellation = null;
    if (this.squirrelStaged) this.updater.autoInstallOnAppQuit = false;
  }

  /** The newest update can be installed now. */
  private downloaded(): void {
    const { newest, state } = this.status;
    if (!newest || state !== 'downloading') return;
    this.log('info', `update downloaded: ${newest.version}`);
    this.send(this.telemetry?.downloaded(newest.version));
    this.updater.autoInstallOnAppQuit = true;
    this.apply({ type: 'downloaded' });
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
    const message =
      full
        .split('\n')
        .find((line) => line.trim())
        ?.trim() ?? full;
    // Most failures come twice, emitted and rejected with. The first moved the
    // status on, so the second would be read as a failure of where it landed.
    if (err === this.lastFailure) return message;
    this.lastFailure = err;
    this.log('error', `during ${this.installing ? 'install' : this.status.state}: ${full}`);
    this.send(this.telemetry?.failed(this.status, err, this.installing ? 'install' : undefined));
    this.apply({ type: this.installing ? 'install-failed' : 'error', message });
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
    this.checkForUpdates({ source: 'background' }).catch((err: unknown) =>
      caught('appUpdate.check', err),
    );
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
