import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  mockSnapshots,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import '@renderer/features/appUpdate';

/* The updater's state from main, and the check and install actions. */

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));

const status = (over: Record<string, unknown> = {}) => ({
  state: 'idle',
  newest: null,
  installable: null,
  failed: null,
  staging: false,
  percent: null,
  lastCheckAt: null,
  checkStartedAt: null,
  lastError: null,
  initialized: true,
  ...over,
});

let api: ReturnType<typeof makeElectronApiMock>;

async function fresh() {
  vi.resetModules();
  const platform = await import('@renderer/platform');
  const { appUpdateModule, useAppUpdate } = await import('@renderer/features/appUpdate');
  return { ...platform, appUpdateModule, useAppUpdate };
}

beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => resetWindow());

describe('appUpdate', () => {
  it('seeds the status on init so a pending update is visible at once', async () => {
    const ready = status({ state: 'ready', newest: { version: '0.16.1', includes: [] } });
    api['events:snapshot'] = mockSnapshots({ 'autoUpdate:status': ready });
    const { runInit, appUpdateModule, useAppUpdate } = await fresh();
    const stop = runInit(appUpdateModule.init);
    await vi.waitFor(() => expect(useAppUpdate.getState().status).toEqual(ready));
    stop();
  });

  it('only logs when the first read fails', async () => {
    const fault = vi.spyOn(console, 'error').mockImplementation(() => {});
    api['events:snapshot'].mockRejectedValue(new Error('main went away'));
    const { runInit, appUpdateModule, useAppUpdate } = await fresh();
    const stop = runInit(appUpdateModule.init);
    await vi.waitFor(() => expect(fault).toHaveBeenCalledTimes(1));
    expect(useAppUpdate.getState().status).toBeNull();
    stop();
    fault.mockRestore();
  });

  it('follows every pushed status and unsubscribes on teardown', async () => {
    const { bus, runInit, appUpdateModule, useAppUpdate } = await fresh();
    const push = (next: unknown) => bus.emit('autoUpdate:status', next as never);
    const stop = runInit(appUpdateModule.init);
    await Promise.resolve();

    push(
      status({ state: 'downloading', percent: 40, newest: { version: '0.16.1', includes: [] } }),
    );
    expect(useAppUpdate.getState().status?.state).toBe('downloading');
    expect(useAppUpdate.getState().status?.percent).toBe(40);

    push(status({ state: 'ready', percent: 100, newest: { version: '0.16.1', includes: [] } }));
    expect(useAppUpdate.getState().status?.state).toBe('ready');

    stop();
    expect(bus.counts()['autoUpdate:status']).toBeUndefined();
  });

  // A check that no-ops (cooldown, or an update already in hand) emits nothing,
  // so the action must reconcile or the UI sticks on "Checking…".
  it('re-reads the status after a check that emitted nothing', async () => {
    const found = status({ state: 'available', newest: { version: '0.16.1', includes: [] } });
    api['events:snapshot'] = mockSnapshots({ 'autoUpdate:status': found });
    const { useAppUpdate } = await fresh();
    await useAppUpdate.getState().check();
    expect(api['autoUpdate:check']).toHaveBeenCalled();
    expect(api['events:snapshot']).toHaveBeenCalledWith('autoUpdate:status');
    expect(useAppUpdate.getState().status).toEqual(found);
  });

  it('surfaces a failed check instead of swallowing it', async () => {
    api['autoUpdate:check'] = vi.fn(() => Promise.resolve({ success: false, error: 'offline' }));
    const { toast, useAppUpdate } = await fresh();
    await useAppUpdate.getState().check();
    expect(toast.failure).toHaveBeenCalledWith(
      'Could not check for updates',
      expect.objectContaining({ message: 'offline' }),
    );
  });

  it('surfaces a failed install instead of swallowing it', async () => {
    api['autoUpdate:quitAndInstall'] = vi.fn(() =>
      Promise.resolve({ success: false, error: 'not ready' }),
    );
    const { toast, useAppUpdate } = await fresh();
    await useAppUpdate.getState().install();
    expect(toast.failure).toHaveBeenCalledWith(
      'Could not install the update',
      expect.objectContaining({ message: 'not ready' }),
    );
  });
});
