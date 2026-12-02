import { autoUpdater, type UpdateInfo, type ProgressInfo } from 'electron-updater';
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
import { TelemetryService } from '@main/services/telemetry';

/**
 * electron-updater for Dash: updates download on their own and install on
 * quit; the renderer gets the whole status on one channel (#173).
 */

let checkInterval: ReturnType<typeof setInterval> | null = null;
let initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
let status: AutoUpdateStatus = initialStatus(false);
let listening = false;
let telemetry: UpdateTelemetry | null = null;

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
const INITIAL_DELAY_MS = 10 * 1000; // 10 seconds
const LOG_MAX_BYTES = 512 * 1024;

function getPreferencePath(): string {
  return join(app.getPath('userData'), 'update-preferences.json');
}

function getLogPath(): string {
  return join(app.getPath('userData'), 'logs', 'updater.log');
}

/** Append one line to <userData>/logs/updater.log, trimming it when it grows. */
function writeLog(level: string, message: string): void {
  try {
    const path = getLogPath();
    mkdirSync(join(app.getPath('userData'), 'logs'), { recursive: true });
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

const fileLogger = {
  info: (m: unknown) => writeLog('info', String(m)),
  warn: (m: unknown) => writeLog('warn', String(m)),
  error: (m: unknown) => writeLog('error', String(m)),
  debug: (_m: unknown) => {
    // Dropped: electron-updater's debug stream is far too chatty for a log
    // the user may be asked to send us.
  },
};

/** Fold an updater event into the status and push the result to the renderer. */
function apply(event: UpdateEvent): void {
  status = reduce(status, event, Date.now());
  publish();
}

/** An update failure: reported (docs/telemetry.md) in the state it happened in, then folded in. */
function fail(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  send(telemetry?.failed(status.state, err, status.availableVersion));
  apply({ type: 'error', message });
  return message;
}

function send(event: TelemetryEvent | null | undefined): void {
  if (event) TelemetryService.capture(event.event, event.properties);
}

function publish(): void {
  broadcast('autoUpdate:status', status);
}

/** Refuse the call in a build without the updater (dev, unpackaged, Windows). */
function requireInitialized(): void {
  if (!status.initialized) {
    throw new IpcError('Auto-update not available in this build', 'UNAVAILABLE');
  }
}

function clearTimers(): void {
  if (checkInterval) {
    clearInterval(checkInterval);
    checkInterval = null;
  }
  if (initialCheckTimer) {
    clearTimeout(initialCheckTimer);
    initialCheckTimer = null;
  }
}

const onWake = (): void => {
  // A failure is already in the status (fail()); a background check has no one to answer.
  AutoUpdateService.checkForUpdates({ source: 'background' }).catch(() => {});
};

function startTimers(): void {
  clearTimers();
  initialCheckTimer = setTimeout(() => {
    initialCheckTimer = null;
    onWake();
  }, INITIAL_DELAY_MS);
  checkInterval = setInterval(onWake, CHECK_INTERVAL_MS);

  // A laptop that was shut for a week should notice on the way back, not four
  // hours later. Both are cheap: shouldCheck() holds them to the cooldown.
  if (!listening) {
    listening = true;
    app.on('browser-window-focus', onWake);
    try {
      powerMonitor.on('resume', onWake);
    } catch {
      // powerMonitor is unavailable before app ready / under tests.
    }
  }
}

function stopListening(): void {
  if (!listening) return;
  listening = false;
  app.removeListener('browser-window-focus', onWake);
  try {
    powerMonitor.removeListener('resume', onWake);
  } catch {
    // see startTimers()
  }
}

export class AutoUpdateService {
  static readPreference(): boolean {
    try {
      const path = getPreferencePath();
      if (!existsSync(path)) return true;
      const raw = JSON.parse(readFileSync(path, 'utf-8'));
      return raw?.autoUpdateEnabled !== false;
    } catch {
      return true;
    }
  }

  static writePreference(enabled: boolean): void {
    try {
      writeFileSync(
        getPreferencePath(),
        JSON.stringify({ autoUpdateEnabled: enabled }, null, 2),
        'utf-8',
      );
    } catch (err) {
      console.error('[AutoUpdate] Failed to persist preference:', err);
    }
  }

  static initialize(): void {
    autoUpdater.removeAllListeners();
    clearTimers();

    status = initialStatus(true);
    telemetry = new UpdateTelemetry(app.getVersion());

    // A restart loses no work: sessions live under Claude Code's supervisor.
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = fileLogger;

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      writeLog('info', `update available: ${info.version}`);
      send(telemetry?.available(info.version));
      apply({
        type: 'available',
        version: info.version,
        releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : null,
      });
    });

    autoUpdater.on('update-not-available', () => {
      apply({ type: 'not-available' });
    });

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      apply({ type: 'progress', percent: progress.percent });
    });

    autoUpdater.on('update-downloaded', () => {
      writeLog('info', `update downloaded: ${status.availableVersion ?? 'unknown'}`);
      send(telemetry?.downloaded(status.availableVersion));
      apply({ type: 'downloaded' });
    });

    autoUpdater.on('error', (err: Error) => {
      writeLog('error', `during ${status.state}: ${err?.message || String(err)}`);
      fail(err);
    });

    if (AutoUpdateService.readPreference()) startTimers();
    publish();
  }

  static getStatus(): AutoUpdateStatus {
    return status;
  }

  static setEnabled(enabled: boolean): void {
    AutoUpdateService.writePreference(enabled);
    // Uninitialized, it is only persisted: the next packaged launch picks it up.
    if (!status.initialized) return;
    if (enabled) {
      startTimers();
    } else {
      clearTimers();
      stopListening();
    }
  }

  static async checkForUpdates(opts: { source?: 'user' | 'background' } = {}): Promise<void> {
    requireInitialized();
    const source = opts.source ?? 'user';
    // Not an error: there is already an update in hand, or we checked a
    // moment ago. The renderer re-reads the status either way.
    if (!shouldCheck(status, source, Date.now())) return;
    apply({ type: 'check-started' });
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      // `error` usually fires too, but not for every rejection. An IpcError, as
      // fail() has reported it already and the IPC layer would report it again.
      throw new IpcError(fail(err), 'UNKNOWN');
    }
  }

  static quitAndInstall(): void {
    requireInitialized();
    if (status.state !== 'ready') throw new IpcError('No update ready to install', 'UNAVAILABLE');
    try {
      // No confirmation dialog: "Restart to update" is the confirmation.
      writeLog('info', `installing ${status.availableVersion ?? 'update'} and restarting`);
      autoUpdater.quitAndInstall();
    } catch (err) {
      // Reported by fail(), as above.
      throw new IpcError(fail(err), 'UNKNOWN');
    }
  }

  static cleanup(): void {
    clearTimers();
    stopListening();
    autoUpdater.removeAllListeners();
    status = initialStatus(false);
  }
}
