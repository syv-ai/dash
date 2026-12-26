import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useSettings } from '@renderer/state/settings';
import { addScheme } from '@shared/links';
import { syncAutoUpdate, syncSettings } from '../settingsSync';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const KEYS = [
  'desktopNotification',
  'commitAttribution',
  'syncShellEnv',
  'defaultEffort',
  'stopSessionsOnQuit',
  'showConversation',
  'themeSource',
  'orchestratorAccess',
  'orchestratorEnabled',
  'orchestratorPrompt',
  'claudeEnvVars',
  'systemHealth',
  'commandPriority',
  'links',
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

/** The keys of every patch pushed so far, one array per push. */
const pushedKeys = () =>
  api['settings:push']!.mock.calls.map(([patch]) => Object.keys(patch as object));

describe('syncSettings', () => {
  it('boot pushes each synced setting once, one key per push', () => {
    const stop = started(syncSettings());
    expect(pushedKeys()).toEqual(KEYS.map((key) => [key]));
    stop();
  });

  it("pushes the orchestrator's role prompt as written, '' for none, null for Dash's own", () => {
    const stop = started(syncSettings());
    expect(api['settings:push']).toHaveBeenCalledWith({ orchestratorPrompt: null });
    api['settings:push']!.mockClear();
    const { setOrchestratorPrompt } = useSettings.getState();
    setOrchestratorPrompt('Be brief.');
    setOrchestratorPrompt('');
    setOrchestratorPrompt(null);
    expect(api['settings:push']!.mock.calls).toEqual([
      [{ orchestratorPrompt: 'Be brief.' }],
      [{ orchestratorPrompt: '' }],
      [{ orchestratorPrompt: null }],
    ]);
    stop();
  });

  it('a change pushes exactly that setting', () => {
    const stop = started(syncSettings());
    api['settings:push']!.mockClear();
    useSettings.getState().setStopSessionsOnQuit(!useSettings.getState().stopSessionsOnQuit);
    useSettings.getState().setMemoryWarningGb(useSettings.getState().memoryWarningGb + 1);
    const s = useSettings.getState();
    expect(api['settings:push']!.mock.calls).toEqual([
      [{ stopSessionsOnQuit: s.stopSessionsOnQuit }],
      [
        {
          systemHealth: {
            alerts: s.memoryWarning,
            indicator: s.systemHealthIcon,
            thresholdGb: s.memoryWarningGb,
          },
        },
      ],
    ]);
    stop();
  });

  it('no commit attribution crosses as null, which survives the wire', () => {
    useSettings.getState().setCommitAttribution(undefined);
    const stop = started(syncSettings());
    expect(api['settings:push']).toHaveBeenCalledWith({ commitAttribution: null });
    useSettings.getState().setCommitAttribution('Made by me');
    expect(api['settings:push']).toHaveBeenLastCalledWith({ commitAttribution: 'Made by me' });
    stop();
  });

  it('a link type added pushes the links main opens by', () => {
    const stop = started(syncSettings());
    api['settings:push']!.mockClear();
    useSettings.getState().setLinks((prev) => addScheme(prev, 'dash-smoke'));
    expect(api['settings:push']).toHaveBeenCalledExactlyOnceWith({
      links: { schemes: ['dash-smoke'], alwaysOpenSchemes: [], alwaysOpenFileTypes: [] },
    });
    stop();
  });

  it('an unchanged set does not push', () => {
    const stop = started(syncSettings());
    const s = useSettings.getState();
    s.setSyncShellEnv(s.syncShellEnv);
    s.setCustomClaudeEnvVars({ ...s.customClaudeEnvVars });
    s.setShowTaskTokens(!s.showTaskTokens); // not synced
    expect(api['settings:push']).toHaveBeenCalledTimes(KEYS.length);
    stop();
  });

  it('teardown stops pushing', () => {
    syncSettings()();
    api['settings:push']!.mockClear();
    useSettings.getState().setTheme('dark');
    expect(api['settings:push']).not.toHaveBeenCalled();
  });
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
