import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutoUpdateStatus } from '@shared/autoUpdate';
import type { TelemetryEvent } from '@main/services/telemetry';

import {
  AutoUpdateService,
  type SquirrelStaged,
  type Updater,
  type WakeSubscription,
} from '../AutoUpdateService';

/** electron-updater, faked: its events are emitted by the test. */
const makeUpdater = () =>
  Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(
      async (): Promise<{ cancellationToken: { cancel: () => void } } | null> => null,
    ),
    downloadUpdate: vi.fn(async (): Promise<string[]> => []),
    quitAndInstall: vi.fn(),
    autoDownload: true,
    autoInstallOnAppQuit: false,
    fullChangelog: false,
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

/** Squirrel.Mac's own word, as the test emits it. */
const squirrelStaged: SquirrelStaged = (listener) => {
  wakes.on('staged', listener);
  return () => wakes.removeListener('staged', listener);
};

const build = (
  updaterOf: () => Updater = () => updater as unknown as Updater,
  staged: SquirrelStaged | null = null,
) =>
  new AutoUpdateService({
    updater: updaterOf,
    notify,
    capture,
    userData: () => userData,
    version: () => '1.0.0',
    wakes: subscribe,
    squirrelStaged: staged,
  });

const lastStatus = () => service.getStatus();

/** A check that finds `version`, as electron-updater runs it; the cancel of the download it starts. */
const find = async (version: string, source: 'user' | 'background' = 'user', info = {}) => {
  const cancel = vi.fn();
  updater.checkForUpdates.mockImplementationOnce(async () => {
    updater.emit('update-available', { version, ...info });
    return { cancellationToken: { cancel } };
  });
  await service.checkForUpdates({ source });
  return cancel;
};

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
  it('installs on quit, and publishes its status', () => {
    service.initialize();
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

  it("folds the updater's events into the status and reports them", async () => {
    service.initialize();
    await find('2.0.0', 'user', {
      releaseNotes: [{ version: '2.0.0' }, { version: '1.1.0' }],
    });
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(lastStatus()).toMatchObject({
      state: 'downloading',
      newest: { version: '2.0.0', includes: ['1.1.0'] },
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
    expect(lastStatus()).toMatchObject({ state: 'available', failed: { error: 'disk full' } });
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
  it('runs a user check past the cooldown, but not during a download', async () => {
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

describe('a release newer than the one ready', () => {
  const macService = () => {
    service = build(undefined, squirrelStaged);
    service.initialize();
  };
  const ready = async (version: string) => {
    await find(version);
    updater.emit('update-downloaded');
    wakes.emit('staged');
  };

  it('downloads once a background check finds it, and an update found again does not', async () => {
    service.initialize();
    await ready('2.0.0');
    vi.advanceTimersByTime(5 * 60_000);
    await find('2.0.0', 'background');
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updater.autoDownload).toBe(false);

    vi.advanceTimersByTime(5 * 60_000);
    await find('2.1.0', 'background');
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(lastStatus()).toMatchObject({ state: 'downloading', newest: { version: '2.1.0' } });
  });

  it('is ready on macOS only once Squirrel has it, the older one installable until handed over', async () => {
    macService();
    await ready('2.0.0');
    await find('2.1.0');
    expect(lastStatus().installable?.version).toBe('2.0.0');
    updater.emit('update-downloaded');
    expect(lastStatus()).toMatchObject({ state: 'downloading', installable: null });
    expect(() => service.quitAndInstall()).toThrow('No update ready to install');

    wakes.emit('staged');
    expect(lastStatus()).toMatchObject({ state: 'ready', installable: { version: '2.1.0' } });
  });

  // electron-updater hands a finished download to Squirrel, which deletes the
  // older update, only while autoInstallOnAppQuit is on.
  it('stops the newer download, and any hand-over, before it installs the older one', async () => {
    macService();
    await ready('2.0.0');
    const cancel = await find('2.1.0');
    expect(updater.autoInstallOnAppQuit).toBe(true);
    updater.quitAndInstall.mockImplementationOnce(() => {
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(updater.autoInstallOnAppQuit).toBe(false);
    });
    service.quitAndInstall();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
    expect(lastStatus()).toMatchObject({ state: 'ready', newest: { version: '2.0.0' } });
  });

  it('stops it on a plain quit too', async () => {
    macService();
    await ready('2.0.0');
    const cancel = await find('2.1.0');
    service.dispose();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(updater.autoInstallOnAppQuit).toBe(false);
  });

  it('starts no download from a check still running as Dash restarts', async () => {
    macService();
    await ready('2.0.0');
    updater.checkForUpdates.mockImplementationOnce(async () => {
      service.quitAndInstall();
      updater.emit('update-available', { version: '2.1.0' });
      return null;
    });
    await service.checkForUpdates();
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('reads a failed install as its own, and downloads the newer release at the next check', async () => {
    macService();
    await ready('2.0.0');
    await find('2.1.0');
    capture.mockClear();
    service.quitAndInstall();
    updater.emit('error', new Error('locked'));
    expect(lastStatus()).toMatchObject({
      state: 'ready',
      installable: { version: '2.0.0' },
      failed: null,
      lastError: 'locked',
    });
    expect(capture.mock.calls.map(([e]) => e.properties)).toEqual([
      expect.objectContaining({ stage: 'install', to_version: '2.0.0' }),
    ]);
    await find('2.1.0');
    expect(lastStatus().state).toBe('downloading');
    expect(updater.autoInstallOnAppQuit).toBe(true);
  });

  it("reads an install that fails during a check as the install's, the check still running", async () => {
    macService();
    await ready('2.0.0');
    capture.mockClear();
    updater.checkForUpdates.mockImplementationOnce(async () => {
      service.quitAndInstall();
      updater.emit('error', new Error('locked'));
      expect(lastStatus()).toMatchObject({ state: 'ready', lastError: 'locked' });
      expect(lastStatus().checkStartedAt).not.toBeNull();
      updater.emit('update-not-available');
      return null;
    });
    await service.checkForUpdates();
    expect(capture.mock.calls.map(([e]) => e.properties)).toEqual([
      expect.objectContaining({ stage: 'install' }),
    ]);
  });

  it('stages an update Squirrel refused again only when the person checks', async () => {
    macService();
    await find('2.1.0');
    updater.emit('update-downloaded');
    updater.emit('error', new Error('not authorized'));
    vi.advanceTimersByTime(5 * 60_000);
    await find('2.1.0', 'background');
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    await find('2.1.0');
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
  });

  it('stages a refused update when the person checks during a background check', async () => {
    macService();
    await find('2.1.0');
    updater.emit('update-downloaded');
    updater.emit('error', new Error('not authorized'));
    vi.advanceTimersByTime(5 * 60_000);
    let answer = () => {};
    updater.checkForUpdates.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve));
      updater.emit('update-available', { version: '2.1.0' });
      return { cancellationToken: { cancel: vi.fn() } };
    });
    const background = service.checkForUpdates({ source: 'background' });
    await service.checkForUpdates();
    answer();
    await background;
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
  });

  // Without Squirrel the older file is deleted as the download starts, and an
  // install on quit from its path would take the running AppImage with it.
  it('installs nothing on quit without Squirrel until its download is in', async () => {
    service.initialize();
    await ready('2.0.0');
    expect(updater.autoInstallOnAppQuit).toBe(true);
    await find('2.1.0');
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(() => service.quitAndInstall()).toThrow('No update ready to install');
    updater.emit('error', new Error('network'));
    expect(updater.autoInstallOnAppQuit).toBe(false);
    await find('2.1.0');
    updater.emit('update-downloaded');
    expect(updater.autoInstallOnAppQuit).toBe(true);
    service.dispose();
    expect(updater.autoInstallOnAppQuit).toBe(true);
  });

  it('counts one failed download, emitted twice, and goes back to the older update', async () => {
    macService();
    await ready('2.0.0');
    await find('2.1.0');
    capture.mockClear();
    const failure = new Error('network');
    updater.emit('error', failure);
    updater.emit('error', failure);
    expect(lastStatus()).toMatchObject({ state: 'ready', installable: { version: '2.0.0' } });
    expect(capture.mock.calls.map(([e]) => e.properties)).toEqual([
      expect.objectContaining({ stage: 'download', to_version: '2.1.0' }),
    ]);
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
    service = build(undefined, squirrelStaged);
    service.initialize();
    service.dispose();
    expect(wakeListeners()).toBe(0);
    expect(wakes.listenerCount('staged')).toBe(0);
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
      squirrelStaged: null,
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
