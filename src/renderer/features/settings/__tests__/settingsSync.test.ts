import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useSettings } from '@renderer/state/settings';
import { syncAutoUpdate } from '../settingsSync';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const initial = useSettings.getState();

beforeEach(() => {
  useSettings.setState(initial, true);
  api = makeElectronApiMock() as typeof api;
  api['autoUpdate:setEnabled'] = vi.fn(() => Promise.resolve({ success: true }));
  vi.stubGlobal('window', { electronAPI: api });
});
const stops: Array<() => void> = [];
const started = (stop: () => void) => (stops.push(stop), stop);
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
});

describe('auto-update (main-backed)', () => {
  it('auto-update: nothing is pushed before hydration', () => {
    api['autoUpdate:getEnabled'] = vi.fn(() => new Promise(() => {}));
    const stop = started(syncAutoUpdate());
    useSettings.getState().setAutoUpdateEnabled(false);
    expect(api['autoUpdate:setEnabled']).not.toHaveBeenCalled();
    stop();
  });

  it('applies main’s value without pushing it back, then pushes each change', async () => {
    useSettings.getState().setAutoUpdateEnabled(true);
    api['autoUpdate:getEnabled'] = vi.fn(() => Promise.resolve({ success: true, data: false }));
    const stop = started(syncAutoUpdate());
    await vi.waitFor(() => expect(useSettings.getState().autoUpdateEnabled).toBe(false));
    expect(api['autoUpdate:setEnabled']).not.toHaveBeenCalled();
    useSettings.getState().setAutoUpdateEnabled(true);
    expect(api['autoUpdate:setEnabled']).toHaveBeenCalledExactlyOnceWith(true);
    stop();
  });

  it('a toggle before hydration wins and is pushed once', async () => {
    useSettings.getState().setAutoUpdateEnabled(true);
    const read = deferred<{ success: boolean; data: boolean }>();
    api['autoUpdate:getEnabled'] = vi.fn(() => read.promise);
    const stop = started(syncAutoUpdate());
    useSettings.getState().setAutoUpdateEnabled(false);
    read.resolve({ success: true, data: true });
    await vi.waitFor(() => expect(api['autoUpdate:setEnabled']).toHaveBeenCalled());
    expect(useSettings.getState().autoUpdateEnabled).toBe(false);
    expect(api['autoUpdate:setEnabled']).toHaveBeenCalledExactlyOnceWith(false);
    stop();
  });

  it.each([
    ['refused', 'warn', () => Promise.resolve({ success: false, error: 'no file' })],
    ['thrown', 'error', () => Promise.reject(new Error('main is gone'))],
  ] as const)(
    'a %s read still hydrates, so a change made meanwhile and later ones are pushed',
    async (_, level, fail) => {
      useSettings.getState().setAutoUpdateEnabled(true);
      const read = deferred<void>();
      api['autoUpdate:getEnabled'] = vi.fn(() => read.promise.then(fail));
      const log = vi.spyOn(console, level).mockImplementation(() => {});
      const stop = started(syncAutoUpdate());
      useSettings.getState().setAutoUpdateEnabled(false);
      read.resolve();
      await vi.waitFor(() =>
        expect(api['autoUpdate:setEnabled']).toHaveBeenCalledExactlyOnceWith(false),
      );
      useSettings.getState().setAutoUpdateEnabled(true);
      expect(api['autoUpdate:setEnabled']).toHaveBeenLastCalledWith(true);
      expect(log).toHaveBeenCalledOnce();
      log.mockRestore();
      stop();
    },
  );

  it('a read that lands after teardown changes nothing', async () => {
    useSettings.getState().setAutoUpdateEnabled(true);
    const read = deferred<{ success: boolean; data: boolean }>();
    api['autoUpdate:getEnabled'] = vi.fn(() => read.promise);
    const stop = syncAutoUpdate();
    stop();
    read.resolve({ success: true, data: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(useSettings.getState().autoUpdateEnabled).toBe(true);
    expect(api['autoUpdate:setEnabled']).not.toHaveBeenCalled();
  });
});
