import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useSettings } from '@renderer/state/settings';
import { useProjects } from '@renderer/state/projects';
import {
  SYNCED,
  createMainBackedSetting,
  detectIdes,
  preferredIdeAfterDetect,
  syncAutoUpdate,
  syncSettings,
} from '../settingsSync';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const PUSHES = [
  'setDesktopNotification',
  'setCommitAttribution',
  'setSyncShellEnv',
  'setDefaultEffort',
  'setStopSessionsOnQuit',
  'setThemeSource',
  'setOrchestratorAccess',
  'setClaudeEnvVars',
  'systemHealthConfigure',
] as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const initial = useSettings.getState();

beforeEach(() => {
  useSettings.setState(initial, true);
  api = makeElectronApiMock(
    Object.fromEntries(PUSHES.map((name) => [name, vi.fn()])),
  ) as typeof api;
  api.autoUpdateSetEnabled = vi.fn(() => Promise.resolve({ success: true }));
  vi.stubGlobal('window', { electronAPI: api });
});
const stops: Array<() => void> = [];
const started = (stop: () => void) => (stops.push(stop), stop);
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
});

const pushCounts = () => PUSHES.map((name) => api[name]!.mock.calls.length);

describe('syncSettings', () => {
  it('boot pushes every synced setting once', () => {
    const stop = started(syncSettings());
    expect(SYNCED).toHaveLength(PUSHES.length);
    expect(pushCounts()).toEqual(PUSHES.map(() => 1));
    stop();
  });

  it('a change pushes only that setting', () => {
    const stop = started(syncSettings());
    useSettings.getState().setStopSessionsOnQuit(!useSettings.getState().stopSessionsOnQuit);
    useSettings.getState().setMemoryWarningGb(useSettings.getState().memoryWarningGb + 1);
    expect(api.setStopSessionsOnQuit).toHaveBeenCalledTimes(2);
    expect(api.systemHealthConfigure).toHaveBeenLastCalledWith({
      alerts: useSettings.getState().memoryWarning,
      indicator: useSettings.getState().systemHealthIcon,
      thresholdGb: useSettings.getState().memoryWarningGb,
    });
    expect(api.systemHealthConfigure).toHaveBeenCalledTimes(2);
    expect(api.setCommitAttribution).toHaveBeenCalledTimes(1);
    stop();
  });

  it('an unchanged set does not push', () => {
    const stop = started(syncSettings());
    const s = useSettings.getState();
    s.setSyncShellEnv(s.syncShellEnv);
    s.setCustomClaudeEnvVars({ ...s.customClaudeEnvVars });
    s.setShowTaskTokens(!s.showTaskTokens); // not synced
    expect(pushCounts()).toEqual(PUSHES.map(() => 1));
    stop();
  });

  it('teardown stops pushing', () => {
    syncSettings()();
    useSettings.getState().setTheme('dark');
    expect(api.setThemeSource).toHaveBeenCalledTimes(1);
  });
});

describe('auto-update (main-backed)', () => {
  it('auto-update: nothing is pushed before hydration', () => {
    api.autoUpdateGetEnabled = vi.fn(() => new Promise(() => {}));
    const stop = started(syncAutoUpdate());
    useSettings.getState().setAutoUpdateEnabled(false);
    expect(api.autoUpdateSetEnabled).not.toHaveBeenCalled();
    stop();
  });

  it('applies main’s value without pushing it back, then pushes each change', async () => {
    useSettings.getState().setAutoUpdateEnabled(true);
    api.autoUpdateGetEnabled = vi.fn(() => Promise.resolve({ success: true, data: false }));
    const stop = started(syncAutoUpdate());
    await vi.waitFor(() => expect(useSettings.getState().autoUpdateEnabled).toBe(false));
    expect(api.autoUpdateSetEnabled).not.toHaveBeenCalled();
    useSettings.getState().setAutoUpdateEnabled(true);
    expect(api.autoUpdateSetEnabled).toHaveBeenCalledExactlyOnceWith(true);
    stop();
  });

  // Race #4 (V7).
  it('a toggle before hydration wins and is pushed once', async () => {
    useSettings.getState().setAutoUpdateEnabled(true);
    const read = deferred<{ success: boolean; data: boolean }>();
    api.autoUpdateGetEnabled = vi.fn(() => read.promise);
    const stop = started(syncAutoUpdate());
    useSettings.getState().setAutoUpdateEnabled(false);
    read.resolve({ success: true, data: true });
    await vi.waitFor(() => expect(api.autoUpdateSetEnabled).toHaveBeenCalled());
    expect(useSettings.getState().autoUpdateEnabled).toBe(false);
    expect(api.autoUpdateSetEnabled).toHaveBeenCalledExactlyOnceWith(false);
    stop();
  });

  it('a failed read still hydrates, so a change made meanwhile and later ones are pushed', async () => {
    let rejectRead!: (error: Error) => void;
    const write = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stop = createMainBackedSetting<boolean>({
      read: () => new Promise((_, reject) => (rejectRead = reject)),
      write,
      select: (s) => s.autoUpdateEnabled,
      apply: vi.fn(),
    });
    useSettings.getState().setAutoUpdateEnabled(false);
    rejectRead(new Error('main is gone'));
    await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(false));
    useSettings.getState().setAutoUpdateEnabled(true);
    expect(write).toHaveBeenLastCalledWith(true);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    stop();
  });

  it('a read that lands after teardown changes nothing', async () => {
    const read = deferred<boolean | undefined>();
    const write = vi.fn();
    const apply = vi.fn();
    const stop = createMainBackedSetting({
      read: () => read.promise,
      write,
      select: (s) => s.autoUpdateEnabled,
      apply,
    });
    stop();
    read.resolve(false);
    await Promise.resolve();
    expect(apply).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('detectIdes', () => {
  it('lists the installed IDEs and drops a stored one that is gone', async () => {
    useSettings.getState().setPreferredIDE('zed');
    api.detectAvailableIDEs = vi.fn(() =>
      Promise.resolve({ success: true, data: [{ id: 'cursor', label: 'Cursor' }] }),
    );
    detectIdes();
    await vi.waitFor(() =>
      expect(useProjects.getState().availableIDEs).toEqual([{ id: 'cursor', label: 'Cursor' }]),
    );
    expect(useSettings.getState().preferredIDE).toBe('auto');
  });
});

describe('preferredIdeAfterDetect (self-heal an uninstalled IDE)', () => {
  const detected = [{ id: 'vscode' }, { id: 'cursor' }];

  it('keeps an installed choice', () => {
    expect(preferredIdeAfterDetect('cursor', detected)).toBe('cursor');
  });

  it('falls back to auto when the chosen IDE is gone', () => {
    expect(preferredIdeAfterDetect('zed', detected)).toBe('auto');
  });

  it('never touches auto or custom', () => {
    expect(preferredIdeAfterDetect('auto', [])).toBe('auto');
    expect(preferredIdeAfterDetect('custom', [])).toBe('custom');
  });
});
