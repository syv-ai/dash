import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutoUpdateStatus } from '@shared/autoUpdate';
import type { TelemetryEvent } from '@main/services/telemetry';

import { AutoUpdateService, type Updater, type WakeSubscription } from '../AutoUpdateService';

/** electron-updater, faked: its events are emitted by the test. */
const makeUpdater = () =>
  Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => null),
    quitAndInstall: vi.fn(),
    autoDownload: false,
    autoInstallOnAppQuit: false,
    logger: null,
  });

let updater: ReturnType<typeof makeUpdater>;
let notify: ReturnType<typeof vi.fn<(status: AutoUpdateStatus) => void>>;
let capture: ReturnType<typeof vi.fn<(event: TelemetryEvent) => void>>;
let service: AutoUpdateService;
let userData: string;
/** A window's focus or the machine's resume, as the test emits it. */
let wakes: EventEmitter;
const wake = () => wakes.emit('wake');
const wakeListeners = () => wakes.listenerCount('wake');

const subscribe: WakeSubscription = (listener) => {
  wakes.on('wake', listener);
  return () => wakes.removeListener('wake', listener);
};

const build = (updaterOf: () => Updater = () => updater as unknown as Updater) =>
  new AutoUpdateService({
    updater: updaterOf,
    notify,
    capture,
    userData: () => userData,
    version: () => '1.0.0',
    wakes: subscribe,
  });

const lastStatus = () => service.getStatus();

beforeEach(() => {
  vi.useFakeTimers();
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-autoupdate-'));
  wakes = new EventEmitter();
  updater = makeUpdater();
  notify = vi.fn();
  capture = vi.fn();
  service = build();
});

afterEach(() => {
  service.dispose();
  vi.useRealTimers();
  fs.rmSync(userData, { recursive: true, force: true });
});

describe('AutoUpdateService preference', () => {
  it('is on until written off, and reads a corrupt file as on', () => {
    expect(service.readPreference()).toBe(true);
    service.writePreference(false);
    expect(service.readPreference()).toBe(false);
    fs.writeFileSync(path.join(userData, 'update-preferences.json'), '{ nope');
    expect(service.readPreference()).toBe(true);
  });

  it('only persists a change before initialize, arming no check', () => {
    service.setEnabled(false);
    expect(service.readPreference()).toBe(false);
    service.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(wakeListeners()).toBe(0);
  });
});

describe('AutoUpdateService before initialize', () => {
  it('refuses a check and an install, and reads as uninitialized', async () => {
    expect(lastStatus().initialized).toBe(false);
    await expect(service.checkForUpdates()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(() => service.quitAndInstall()).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' }),
    );
  });
});

describe('service.initialize', () => {
  it('downloads on its own, installs on quit, and publishes its status', () => {
    service.initialize();
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(lastStatus()).toMatchObject({ initialized: true, state: 'idle' });
    expect(notify).toHaveBeenLastCalledWith(lastStatus());
  });

  it('checks after its first delay and on focus or wake, each once per cooldown', async () => {
    service.initialize();
    vi.advanceTimersByTime(9_999);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    updater.emit('update-not-available');

    wake();
    wake();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * 60_000);
    wake();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('arms no check while the preference is off', () => {
    service.writePreference(false);
    service.initialize();
    vi.advanceTimersByTime(5 * 60 * 60_000);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(wakeListeners()).toBe(0);
  });

  it("folds the updater's events into the status and reports them", () => {
    service.initialize();
    updater.emit('update-available', { version: '2.0.0', releaseNotes: 'notes' });
    expect(lastStatus()).toMatchObject({
      state: 'available',
      availableVersion: '2.0.0',
      releaseNotes: 'notes',
    });
    updater.emit('download-progress', { percent: 41.6 });
    expect(lastStatus()).toMatchObject({ state: 'downloading', percent: 42 });
    updater.emit('update-downloaded');
    expect(lastStatus().state).toBe('ready');
    expect(capture.mock.calls.map(([e]) => e.event)).toEqual([
      'app_update_available',
      'app_update_downloaded',
    ]);
    expect(notify).toHaveBeenLastCalledWith(lastStatus());
  });

  it('reports an updater error in the state it happened in, and logs it', () => {
    service.initialize();
    updater.emit('update-available', { version: '2.0.0' });
    updater.emit('download-progress', { percent: 10 });
    updater.emit('error', new Error('disk full'));
    expect(lastStatus()).toMatchObject({ state: 'available', lastError: 'disk full' });
    expect(capture).toHaveBeenLastCalledWith({
      event: 'app_update_failed',
      properties: expect.objectContaining({ stage: 'download', to_version: '2.0.0' }),
    });
    expect(fs.readFileSync(path.join(userData, 'logs', 'updater.log'), 'utf-8')).toMatch(
      /\[error\] during downloading: disk full/,
    );
  });

  it('drops the listeners of an earlier initialize', () => {
    service.initialize();
    service.initialize();
    expect(updater.listenerCount('update-available')).toBe(1);
    expect(wakeListeners()).toBe(1);
  });
});

describe('service.checkForUpdates', () => {
  it('runs a user check past the cooldown, but not with an update in hand', async () => {
    service.initialize();
    await service.checkForUpdates();
    updater.emit('update-not-available');
    await service.checkForUpdates();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    updater.emit('update-available', { version: '2.0.0' });
    await service.checkForUpdates();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('answers a rejected check with an IpcError carrying its message, folded into the status', async () => {
    service.initialize();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await expect(service.checkForUpdates()).rejects.toMatchObject({
      message: 'offline',
      code: 'UNKNOWN',
    });
    expect(lastStatus()).toMatchObject({ state: 'idle', lastError: 'offline' });
  });

  it('says a failed request by its first line, and logs all of it once, emitted or only rejected', async () => {
    const message =
      '404 Not Found\n"method: GET url: https://x/latest-mac.yml"\nHeaders: {\n  "a": "b"\n}';
    const logged = () =>
      fs.readFileSync(path.join(userData, 'logs', 'updater.log'), 'utf-8').split(message).length -
      1;
    service.initialize();
    updater.checkForUpdates.mockRejectedValueOnce(new Error(message));
    await expect(service.checkForUpdates()).rejects.toThrow(/^404 Not Found$/);
    expect(lastStatus().lastError).toBe('404 Not Found');
    expect(logged()).toBe(1);
    updater.checkForUpdates.mockImplementationOnce(() => {
      const failure = new Error(message);
      updater.emit('error', failure);
      return Promise.reject(failure);
    });
    await expect(service.checkForUpdates()).rejects.toThrow(/^404 Not Found$/);
    expect(logged()).toBe(2);
  });
});

describe('service.quitAndInstall', () => {
  it('refuses until an update is ready, then installs it', () => {
    service.initialize();
    expect(() => service.quitAndInstall()).toThrow('No update ready to install');
    updater.emit('update-available', { version: '2.0.0' });
    updater.emit('update-downloaded');
    service.quitAndInstall();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('answers a throwing install with an IpcError', () => {
    service.initialize();
    updater.emit('update-available', { version: '2.0.0' });
    updater.emit('update-downloaded');
    updater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error('locked');
    });
    expect(() => service.quitAndInstall()).toThrow(
      expect.objectContaining({ message: 'locked', code: 'UNKNOWN' }),
    );
  });
});

describe('service.setEnabled', () => {
  it('stops and restarts the checks and their listeners once initialized', () => {
    service.initialize();
    service.setEnabled(false);
    expect(wakeListeners()).toBe(0);
    vi.advanceTimersByTime(5 * 60 * 60_000);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();

    service.setEnabled(true);
    expect(wakeListeners()).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });
});

describe('service.dispose', () => {
  it('leaves the platform updater unbuilt when it never initialized (a dev run, Windows)', () => {
    const updaterOf = vi.fn(() => updater as unknown as Updater);
    build(updaterOf).dispose();
    expect(updaterOf).not.toHaveBeenCalled();
  });

  it('stops the checks, removes every listener and reads as uninitialized', () => {
    service.initialize();
    service.dispose();
    expect(wakeListeners()).toBe(0);
    expect(updater.listenerCount('error')).toBe(0);
    expect(lastStatus().initialized).toBe(false);
    vi.advanceTimersByTime(5 * 60 * 60_000);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });
});

describe('AutoUpdateService by default', () => {
  afterEach(() => {
    vi.doUnmock('@main/utils/broadcast');
    vi.doUnmock('@main/services/telemetry');
    vi.resetModules();
  });

  it('broadcasts its status to the renderer and reports its events to telemetry', async () => {
    const broadcast = vi.fn();
    const telemetryCapture = vi.fn();
    vi.resetModules();
    vi.doMock('@main/utils/broadcast', () => ({ broadcast }));
    vi.doMock('@main/services/telemetry', () => ({
      telemetryService: { capture: telemetryCapture },
    }));
    const { AutoUpdateService: Fresh } = await import('../AutoUpdateService');
    const wired = new Fresh({
      updater: () => updater as unknown as Updater,
      userData: () => userData,
      version: () => '1.0.0',
      wakes: subscribe,
    });

    wired.initialize();
    updater.emit('update-available', { version: '2.0.0' });
    expect(broadcast).toHaveBeenLastCalledWith('autoUpdate:status', wired.getStatus());
    expect(telemetryCapture).toHaveBeenCalledWith('app_update_available', {
      to_version: '2.0.0',
      from_version: '1.0.0',
    });
    wired.dispose();
  });
});
