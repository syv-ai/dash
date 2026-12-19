import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

type Updater = EventEmitter & {
  checkForUpdates: Mock<() => Promise<unknown>>;
  quitAndInstall: Mock<() => void>;
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
};

/** The updater, the app and powerMonitor, each built as its module is mocked. */
const fake = vi.hoisted(() => ({
  updater: null as unknown as Updater,
  app: null as unknown as EventEmitter,
  powerMonitor: null as unknown as EventEmitter,
  userData: '',
  broadcast: vi.fn(),
  capture: vi.fn(),
}));

vi.mock('electron-updater', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  fake.updater = Object.assign(new Emitter(), {
    checkForUpdates: vi.fn(async () => undefined),
    quitAndInstall: vi.fn(),
    autoDownload: false,
    autoInstallOnAppQuit: false,
  });
  return { autoUpdater: fake.updater };
});
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  fake.app = Object.assign(new Emitter(), {
    getPath: () => fake.userData,
    getVersion: () => '1.0.0',
  });
  fake.powerMonitor = new Emitter();
  return { app: fake.app, powerMonitor: fake.powerMonitor };
});
vi.mock('@main/utils/broadcast', () => ({ broadcast: fake.broadcast }));
vi.mock('@main/services/telemetry', () => ({ TelemetryService: { capture: fake.capture } }));

import { AutoUpdateService } from '../AutoUpdateService';

const lastStatus = () => AutoUpdateService.getStatus();

beforeEach(() => {
  vi.useFakeTimers();
  fake.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-autoupdate-'));
  fake.broadcast.mockClear();
  fake.capture.mockClear();
  fake.updater.checkForUpdates.mockReset().mockResolvedValue(undefined);
  fake.updater.quitAndInstall.mockReset();
});

afterEach(() => {
  AutoUpdateService.cleanup();
  vi.useRealTimers();
  fs.rmSync(fake.userData, { recursive: true, force: true });
});

describe('AutoUpdateService preference', () => {
  it('is on until written off, and reads a corrupt file as on', () => {
    expect(AutoUpdateService.readPreference()).toBe(true);
    AutoUpdateService.writePreference(false);
    expect(AutoUpdateService.readPreference()).toBe(false);
    fs.writeFileSync(path.join(fake.userData, 'update-preferences.json'), '{ nope');
    expect(AutoUpdateService.readPreference()).toBe(true);
  });

  it('only persists a change before initialize, arming no check', () => {
    AutoUpdateService.setEnabled(false);
    expect(AutoUpdateService.readPreference()).toBe(false);
    AutoUpdateService.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();
    expect(fake.app.listenerCount('browser-window-focus')).toBe(0);
  });
});

describe('AutoUpdateService before initialize', () => {
  it('refuses a check and an install, and reads as uninitialized', async () => {
    expect(lastStatus().initialized).toBe(false);
    await expect(AutoUpdateService.checkForUpdates()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(() => AutoUpdateService.quitAndInstall()).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' }),
    );
  });
});

describe('AutoUpdateService.initialize', () => {
  it('downloads on its own, installs on quit, and publishes its status', () => {
    AutoUpdateService.initialize();
    expect(fake.updater.autoDownload).toBe(true);
    expect(fake.updater.autoInstallOnAppQuit).toBe(true);
    expect(lastStatus()).toMatchObject({ initialized: true, state: 'idle' });
    expect(fake.broadcast).toHaveBeenLastCalledWith('autoUpdate:status', lastStatus());
  });

  it('checks after its first delay and on focus or wake, each once per cooldown', async () => {
    AutoUpdateService.initialize();
    vi.advanceTimersByTime(9_999);
    expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    fake.updater.emit('update-not-available');

    fake.app.emit('browser-window-focus');
    fake.powerMonitor.emit('resume');
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * 60_000);
    fake.app.emit('browser-window-focus');
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('arms no check while the preference is off', () => {
    AutoUpdateService.writePreference(false);
    AutoUpdateService.initialize();
    vi.advanceTimersByTime(5 * 60 * 60_000);
    expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();
    expect(fake.app.listenerCount('browser-window-focus')).toBe(0);
  });

  it("folds the updater's events into the status and reports them", () => {
    AutoUpdateService.initialize();
    fake.updater.emit('update-available', { version: '2.0.0', releaseNotes: 'notes' });
    expect(lastStatus()).toMatchObject({
      state: 'available',
      availableVersion: '2.0.0',
      releaseNotes: 'notes',
    });
    fake.updater.emit('download-progress', { percent: 41.6 });
    expect(lastStatus()).toMatchObject({ state: 'downloading', percent: 42 });
    fake.updater.emit('update-downloaded');
    expect(lastStatus().state).toBe('ready');
    expect(fake.capture.mock.calls.map(([event]) => event)).toEqual([
      'app_update_available',
      'app_update_downloaded',
    ]);
    expect(fake.broadcast).toHaveBeenLastCalledWith('autoUpdate:status', lastStatus());
  });

  it('reports an updater error in the state it happened in, and logs it', () => {
    AutoUpdateService.initialize();
    fake.updater.emit('update-available', { version: '2.0.0' });
    fake.updater.emit('download-progress', { percent: 10 });
    fake.updater.emit('error', new Error('disk full'));
    expect(lastStatus()).toMatchObject({ state: 'available', lastError: 'disk full' });
    expect(fake.capture).toHaveBeenLastCalledWith(
      'app_update_failed',
      expect.objectContaining({ stage: 'download', to_version: '2.0.0' }),
    );
    expect(fs.readFileSync(path.join(fake.userData, 'logs', 'updater.log'), 'utf-8')).toMatch(
      /\[error\] during downloading: disk full/,
    );
  });

  it('drops the listeners of an earlier initialize', () => {
    AutoUpdateService.initialize();
    AutoUpdateService.initialize();
    expect(fake.updater.listenerCount('update-available')).toBe(1);
    expect(fake.app.listenerCount('browser-window-focus')).toBe(1);
  });
});

describe('AutoUpdateService.checkForUpdates', () => {
  it('runs a user check past the cooldown, but not with an update in hand', async () => {
    AutoUpdateService.initialize();
    await AutoUpdateService.checkForUpdates();
    fake.updater.emit('update-not-available');
    await AutoUpdateService.checkForUpdates();
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    fake.updater.emit('update-available', { version: '2.0.0' });
    await AutoUpdateService.checkForUpdates();
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('answers a rejected check with an IpcError carrying its message, folded into the status', async () => {
    AutoUpdateService.initialize();
    fake.updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await expect(AutoUpdateService.checkForUpdates()).rejects.toMatchObject({
      message: 'offline',
      code: 'UNKNOWN',
    });
    expect(lastStatus()).toMatchObject({ state: 'idle', lastError: 'offline' });
  });
});

describe('AutoUpdateService.quitAndInstall', () => {
  it('refuses until an update is ready, then installs it', () => {
    AutoUpdateService.initialize();
    expect(() => AutoUpdateService.quitAndInstall()).toThrow('No update ready to install');
    fake.updater.emit('update-available', { version: '2.0.0' });
    fake.updater.emit('update-downloaded');
    AutoUpdateService.quitAndInstall();
    expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('answers a throwing install with an IpcError', () => {
    AutoUpdateService.initialize();
    fake.updater.emit('update-available', { version: '2.0.0' });
    fake.updater.emit('update-downloaded');
    fake.updater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error('locked');
    });
    expect(() => AutoUpdateService.quitAndInstall()).toThrow(
      expect.objectContaining({ message: 'locked', code: 'UNKNOWN' }),
    );
  });
});

describe('AutoUpdateService.setEnabled', () => {
  it('stops and restarts the checks and their listeners once initialized', () => {
    AutoUpdateService.initialize();
    AutoUpdateService.setEnabled(false);
    expect(fake.app.listenerCount('browser-window-focus')).toBe(0);
    expect(fake.powerMonitor.listenerCount('resume')).toBe(0);
    vi.advanceTimersByTime(5 * 60 * 60_000);
    expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();

    AutoUpdateService.setEnabled(true);
    expect(fake.app.listenerCount('browser-window-focus')).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });
});

describe('AutoUpdateService.cleanup', () => {
  it('stops the checks, removes every listener and reads as uninitialized', () => {
    AutoUpdateService.initialize();
    AutoUpdateService.cleanup();
    expect(fake.app.listenerCount('browser-window-focus')).toBe(0);
    expect(fake.powerMonitor.listenerCount('resume')).toBe(0);
    expect(fake.updater.listenerCount('error')).toBe(0);
    expect(lastStatus().initialized).toBe(false);
    vi.advanceTimersByTime(5 * 60 * 60_000);
    expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();
  });
});
