import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  mockSnapshots,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import type { Project, Task } from '@shared/types';

vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
const playNotificationSound = vi.fn();
const playPeonSound = vi.fn();
vi.mock('@renderer/platform/sounds', () => ({
  playNotificationSound: (...a: unknown[]) => playNotificationSound(...a),
  playPeonSound: (...a: unknown[]) => playPeonSound(...a),
}));

const proj = (id: string, over: Partial<Project> = {}): Project =>
  ({
    id,
    name: id,
    path: `/p/${id}`,
    isGitRepo: true,
    gitRemote: null,
    gitBranch: 'main',
    ...over,
  }) as Project;
const task = (id: string, projectId: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId,
    name: id,
    branch: 'b',
    path: `/wt/${id}`,
    useWorktree: true,
    archivedAt: null,
    ...over,
  }) as Task;

async function freshStores() {
  vi.resetModules();
  const rt = await import('../runtimeStore');
  const projects = await import('@renderer/state/projects');
  const settings = await import('@renderer/state/settings');
  const platform = await import('@renderer/platform');
  return {
    bus: platform.bus,
    useRuntime: rt.useRuntime,
    useProjects: projects.useProjects,
    useSettings: settings.useSettings,
  };
}

describe('runtimeStore.refreshTokenRollups', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('fetches global + per-project stats for the loaded projects', async () => {
    api.getGlobalTokenStats = vi.fn(() =>
      Promise.resolve({ success: true, data: { totalTokens: 100, totalCostUsd: 1, taskCount: 3 } }),
    );
    api.getProjectTokenStats = vi.fn((id: string) =>
      Promise.resolve({
        success: true,
        data: { totalTokens: id === 'p1' ? 60 : 40, totalCostUsd: 0.5, taskCount: 1 },
      }),
    );
    const { useRuntime, useProjects } = await freshStores();
    useProjects.setState({ projects: [proj('p1'), proj('p2')] });

    await useRuntime.getState().refreshTokenRollups();

    expect(useRuntime.getState().globalTokenStats).toEqual({
      totalTokens: 100,
      totalCostUsd: 1,
      taskCount: 3,
    });
    expect(useRuntime.getState().projectTokenStats.p1!.totalTokens).toBe(60);
    expect(useRuntime.getState().projectTokenStats.p2!.totalTokens).toBe(40);
  });

  it('init fetches the rollups, and again on each project list change only', async () => {
    const { useRuntime, useProjects } = await freshStores();
    const stop = runInit(useRuntime.getState().init);
    expect(api.getGlobalTokenStats).toHaveBeenCalledTimes(1);
    useProjects.setState({ projects: [proj('p1')] });
    expect(api.getGlobalTokenStats).toHaveBeenCalledTimes(2);
    useProjects.setState({ activeTaskId: 't1' });
    expect(api.getGlobalTokenStats).toHaveBeenCalledTimes(2);
    stop();
    useProjects.setState({ projects: [] });
    expect(api.getGlobalTokenStats).toHaveBeenCalledTimes(2);
  });
});

describe('runtimeStore.init — activity', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    vi.useFakeTimers();
    playNotificationSound.mockClear();
    playPeonSound.mockClear();
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => {
    vi.useRealTimers();
    resetWindow();
  });

  it('stores the latest activity snapshot', async () => {
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    bus.emit('pty:activity', { a: { state: 'busy' } } as never);
    expect(useRuntime.getState().taskActivity).toEqual({ a: { state: 'busy' } });
    cleanup();
  });

  // The snapshot is observed (so a turn under way still finishes) but never
  // handled as a push: a late answer must not sound a transition nobody saw.
  it('observes the initial activity snapshot without playing a sound', async () => {
    let answer: (activity: unknown) => void = () => {};
    const empty = mockSnapshots();
    api.eventSnapshot.mockImplementation((channel) =>
      channel === 'pty:activity'
        ? new Promise((resolve) => (answer = (data) => resolve({ success: true, data })))
        : empty(channel),
    );
    const { bus, useRuntime, useSettings } = await freshStores();
    useSettings.setState({ notificationSound: 'peon', setUnseenTaskIds: vi.fn() } as never);
    const cleanup = runInit(useRuntime.getState().init);

    bus.emit('pty:activity', { x: { state: 'idle' } } as never);
    answer({ x: { state: 'busy' } }); // idle → busy: a push would play peon's "yes"
    await vi.runAllTimersAsync();
    expect(playPeonSound).not.toHaveBeenCalled();
    expect(useRuntime.getState().taskActivity).toEqual({ x: { state: 'busy' } });

    vi.advanceTimersByTime(4000);
    bus.emit('pty:activity', { x: { state: 'idle' } } as never); // the busy spell it observed ends
    expect(playNotificationSound).toHaveBeenCalledWith('peon');
    cleanup();
  });

  it('plays the done sound and marks non-active tasks unseen on a real busy→idle', async () => {
    const { bus, useRuntime, useProjects, useSettings } = await freshStores();
    useProjects.setState({ activeTaskId: 'active' });
    const setUnseenTaskIds = vi.fn();
    useSettings.setState({ notificationSound: 'default', setUnseenTaskIds } as never);
    const cleanup = runInit(useRuntime.getState().init);

    bus.emit('pty:activity', { x: { state: 'idle' } } as never); // establish hasBeenIdle
    bus.emit('pty:activity', { x: { state: 'busy' } } as never); // busy starts
    vi.advanceTimersByTime(4000); // exceed the 3s min-busy guard
    bus.emit('pty:activity', { x: { state: 'idle' } } as never); // busy→idle = done

    expect(playNotificationSound).toHaveBeenCalledWith('default');
    expect(setUnseenTaskIds).toHaveBeenCalled();
    cleanup();
  });

  it('treats a supervisor-stopped session as rested, and busy→stopped as not done', async () => {
    const { bus, useRuntime, useProjects, useSettings } = await freshStores();
    useProjects.setState({ activeTaskId: 'active' });
    const setUnseenTaskIds = vi.fn();
    useSettings.setState({ notificationSound: 'default', setUnseenTaskIds } as never);
    const cleanup = runInit(useRuntime.getState().init);

    bus.emit('pty:activity', { x: { state: 'stopped' } } as never); // parked by the supervisor: counts as rested
    bus.emit('pty:activity', { x: { state: 'busy' } } as never);
    vi.advanceTimersByTime(4000);
    bus.emit('pty:activity', { x: { state: 'stopped' } } as never); // idle-stop mid-flight is not "done"
    expect(playNotificationSound).not.toHaveBeenCalled();

    bus.emit('pty:activity', { x: { state: 'busy' } } as never);
    vi.advanceTimersByTime(4000);
    bus.emit('pty:activity', { x: { state: 'idle' } } as never);
    expect(playNotificationSound).toHaveBeenCalledWith('default');
    cleanup();
  });
});

describe('runtimeStore.init — snapshots', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  afterEach(() => resetWindow());

  it('fills each whole-state event from its snapshot on boot', async () => {
    const limit = { kind: 'session', resetsAt: 0 };
    const update = { state: 'ready', availableVersion: '0.27.0' };
    const claude = { installedVersion: '2.1.300', outdated: [], restart: { phase: 'idle' } };
    api = makeElectronApiMock({
      eventSnapshot: mockSnapshots({
        'pty:activity': { a: { state: 'busy' } },
        'pty:statusLine': { a: { model: 'Opus', contextUsage: null, updatedAt: 1 } },
        'pty:usageLimit': limit,
        'autoUpdate:status': update,
        'claudeUpdate:state': claude,
      }),
    });
    installWindow(api);
    const { useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    await vi.waitFor(() => expect(useRuntime.getState().claudeUpdate).toEqual(claude));

    const s = useRuntime.getState();
    expect(s.taskActivity).toEqual({ a: { state: 'busy' } });
    expect(s.statusLine.a?.model).toBe('Opus');
    expect(s.usageLimit).toEqual(limit);
    expect(s.updateStatus).toEqual(update);
    expect(api.eventSnapshot.mock.calls.map(([channel]) => channel).sort()).toEqual([
      'autoUpdate:status',
      'claudeUpdate:state',
      'pty:activity',
      'pty:statusLine',
      'pty:usageLimit',
    ]);
    cleanup();
  });
  it('leaves the store as it was and only warns when a snapshot fails', async () => {
    const { toast } = await import('@renderer/platform');
    vi.mocked(toast.error).mockClear();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    api = makeElectronApiMock();
    api.eventSnapshot.mockRejectedValue(new Error('main went away'));
    installWindow(api);
    const { useRuntime } = await freshStores();
    const before = useRuntime.getState();
    const cleanup = runInit(useRuntime.getState().init);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(5));

    const s = useRuntime.getState();
    expect(s.taskActivity).toBe(before.taskActivity);
    expect(s.statusLine).toBe(before.statusLine);
    expect(s.usageLimit).toBeNull();
    expect(s.updateStatus).toBeNull();
    expect(s.claudeUpdate).toBeNull();
    expect(warn.mock.calls.map(([message]) => message).sort()).toEqual([
      '[autoUpdate:status] snapshot failed:',
      '[claudeUpdate:state] snapshot failed:',
      '[pty:activity] snapshot failed:',
      '[pty:statusLine] snapshot failed:',
      '[pty:usageLimit] snapshot failed:',
    ]);
    expect(toast.error).not.toHaveBeenCalled();
    cleanup();
    warn.mockRestore();
  });
});

describe('runtimeStore.init — structural sharing', () => {
  beforeEach(() => installWindow(makeElectronApiMock()));
  afterEach(() => resetWindow());

  it("keeps an unchanged task's activity entry, and the map when nothing changed", async () => {
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    bus.emit('pty:activity', {
      a: { state: 'busy', tool: { name: 'Read' } },
      b: { state: 'idle' },
    } as never);
    const first = useRuntime.getState().taskActivity;
    bus.emit('pty:activity', {
      a: { state: 'busy', tool: { name: 'Edit' } },
      b: { state: 'idle' },
    } as never);
    const second = useRuntime.getState().taskActivity;
    expect(second.b).toBe(first.b);
    expect(second.a).not.toBe(first.a);
    bus.emit('pty:activity', {
      a: { state: 'busy', tool: { name: 'Edit' } },
      b: { state: 'idle' },
    } as never);
    expect(useRuntime.getState().taskActivity).toBe(second);
    cleanup();
  });

  it("derives each task's context and keeps it while only the cost moves", async () => {
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    const line = (cost: number) => ({
      contextUsage: { used: 10, total: 100, percentage: 10 },
      cost: { totalCostUsd: cost },
      model: 'Opus',
      updatedAt: cost,
    });
    bus.emit('pty:statusLine', { a: line(1) } as never);
    const first = useRuntime.getState();
    expect(first.contextUsage.a).toEqual({ used: 10, total: 100, percentage: 10 });
    bus.emit('pty:statusLine', { a: line(2) } as never);
    const second = useRuntime.getState();
    expect(second.statusLine).not.toBe(first.statusLine);
    expect(second.contextUsage).toBe(first.contextUsage);
    expect(second.rateLimits).toBeUndefined();
    cleanup();
  });
});

describe('runtimeStore.init — supervisor sessions', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('seeds from sessionList and follows pushed listings', async () => {
    const row = { id: 'abcd1234', cwd: '/p/a', kind: 'background', startedAt: 1 };
    api.sessionList = vi.fn(() => Promise.resolve({ success: true, data: [row] }));
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    await Promise.resolve();
    expect(useRuntime.getState().supervisorSessions).toEqual([row]);
    bus.emit('session:list', []);
    expect(useRuntime.getState().supervisorSessions).toEqual([]);
    cleanup();
  });

  it('adoptSession reloads the project tasks and returns the task', async () => {
    const adopted = task('t9', 'a', { jobId: 'abcd1234' });
    api.sessionAdopt = vi.fn(() => Promise.resolve({ success: true, data: adopted }));
    api.getTasks = vi.fn(() => Promise.resolve({ success: true, data: [adopted] }));
    const { useRuntime, useProjects } = await freshStores();
    useProjects.setState({ projects: [proj('a')] });
    const result = await useRuntime.getState().adoptSession('a', 'abcd1234');
    expect(result).toEqual(adopted);
    expect(api.sessionAdopt).toHaveBeenCalledWith({ projectId: 'a', jobId: 'abcd1234' });
    expect(useProjects.getState().tasksByProject.a).toEqual([adopted]);
  });
});

describe('runtimeStore.init — remote control', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    api.ptyRemoteControlGetAllStates = vi.fn(() => Promise.resolve({ success: true, data: {} }));
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('adds and removes remote-control states by ptyId', async () => {
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);

    bus.emit('rc:stateChanged', { ptyId: 'p', state: { foo: 1 } } as never);
    expect(useRuntime.getState().remoteControlStates.p).toEqual({ foo: 1 });
    bus.emit('rc:stateChanged', { ptyId: 'p', state: null } as never);
    expect(useRuntime.getState().remoteControlStates.p).toBeUndefined();
    cleanup();
  });
});

describe('runtimeStore.init — token stats writeback', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    api.getGlobalTokenStats = vi.fn(() =>
      Promise.resolve({ success: true, data: { totalTokens: 0, totalCostUsd: 0, taskCount: 0 } }),
    );
    api.getProjectTokenStats = vi.fn(() =>
      Promise.resolve({ success: true, data: { totalTokens: 0, totalCostUsd: 0, taskCount: 0 } }),
    );
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it("writes main's push into projectsStore's totals for that task, leaving its Task alone", async () => {
    const { bus, useRuntime, useProjects } = await freshStores();
    const tasks = [task('t1', 'p1'), task('t2', 'p1')];
    useProjects.setState({ tasksByProject: { p1: tasks } });
    const cleanup = runInit(useRuntime.getState().init);

    bus.emit('tokenStats:updated', { taskId: 't2', totalTokens: 999, totalCostUsd: 1.5 });

    expect(useProjects.getState().tokenTotals.t2).toEqual({ totalTokens: 999, totalCostUsd: 1.5 });
    expect(useProjects.getState().tasksByProject.p1).toBe(tasks);
    cleanup();
  });
});

describe('runtimeStore.init — cleanup', () => {
  beforeEach(() => installWindow(makeElectronApiMock()));
  afterEach(() => resetWindow());

  it('unsubscribes everything on cleanup', async () => {
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    expect(Object.keys(bus.counts())).toEqual(
      expect.arrayContaining(['pty:activity', 'rc:stateChanged', 'tokenStats:updated']),
    );

    cleanup();
    expect(bus.counts()).toEqual({});
  });
});

describe('runtimeStore.init — auto-update', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  const status = (over: Record<string, unknown> = {}) => ({
    state: 'idle',
    availableVersion: null,
    releaseNotes: null,
    percent: null,
    lastCheckAt: null,
    checkStartedAt: null,
    lastError: null,
    initialized: true,
    ...over,
  });

  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('seeds the status on init so a pending update is visible at once', async () => {
    const ready = status({ state: 'ready', availableVersion: '0.16.1' });
    api.eventSnapshot = mockSnapshots({ 'autoUpdate:status': ready });

    const { useRuntime } = await freshStores();
    runInit(useRuntime.getState().init);
    await Promise.resolve();
    await Promise.resolve();

    expect(useRuntime.getState().updateStatus).toEqual(ready);
  });

  it('follows every pushed status and unsubscribes on cleanup', async () => {
    const { bus, useRuntime } = await freshStores();
    const push = (next: unknown) => bus.emit('autoUpdate:status', next as never);
    const cleanup = runInit(useRuntime.getState().init);
    await Promise.resolve();

    push(status({ state: 'downloading', percent: 40, availableVersion: '0.16.1' }));
    expect(useRuntime.getState().updateStatus?.state).toBe('downloading');
    expect(useRuntime.getState().updateStatus?.percent).toBe(40);

    push(status({ state: 'ready', percent: 100, availableVersion: '0.16.1' }));
    expect(useRuntime.getState().updateStatus?.state).toBe('ready');

    cleanup();
    expect(bus.counts()['autoUpdate:status']).toBeUndefined();
  });

  // A check that no-ops (cooldown, or an update already in hand) emits nothing,
  // so the action must reconcile or the UI sticks on "Checking…".
  it('re-reads the status after a check that emitted nothing', async () => {
    const found = status({ state: 'available', availableVersion: '0.16.1' });
    api.eventSnapshot = mockSnapshots({ 'autoUpdate:status': found });

    const { useRuntime } = await freshStores();
    await useRuntime.getState().checkForUpdates();

    expect(api.autoUpdateCheck).toHaveBeenCalled();
    expect(api.eventSnapshot).toHaveBeenCalledWith('autoUpdate:status');
    expect(useRuntime.getState().updateStatus).toEqual(found);
  });

  it('surfaces a failed check instead of swallowing it', async () => {
    const { toast } = await import('@renderer/platform');
    api.autoUpdateCheck = vi.fn(() => Promise.resolve({ success: false, error: 'offline' }));

    const { useRuntime } = await freshStores();
    await useRuntime.getState().checkForUpdates();

    expect(toast.error).toHaveBeenCalledWith('offline');
  });

  it('surfaces a failed install instead of swallowing it', async () => {
    const { toast } = await import('@renderer/platform');
    api.autoUpdateQuitAndInstall = vi.fn(() =>
      Promise.resolve({ success: false, error: 'not ready' }),
    );

    const { useRuntime } = await freshStores();
    await useRuntime.getState().installUpdate();

    expect(toast.error).toHaveBeenCalledWith('not ready');
  });
});

describe('runtimeStore new-memory badges', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('loads the counts on init and takes each pushed count', async () => {
    api.memoryNewCounts.mockResolvedValue({ success: true, data: { p1: 2, p2: 0 } });
    const { bus, useRuntime } = await freshStores();
    const cleanup = runInit(useRuntime.getState().init);
    await vi.waitFor(() => expect(useRuntime.getState().newMemoryCounts).toEqual({ p1: 2, p2: 0 }));
    bus.emit('memory:newCount', { projectId: 'p2', count: 1 });
    expect(useRuntime.getState().newMemoryCounts).toEqual({ p1: 2, p2: 1 });
    cleanup();
  });

  it('markMemorySeen clears the badge and records the look in main', async () => {
    const { useRuntime } = await freshStores();
    useRuntime.setState({ newMemoryCounts: { p1: 4, p2: 1 } });
    await useRuntime.getState().markMemorySeen('p1');
    expect(useRuntime.getState().newMemoryCounts).toEqual({ p1: 0, p2: 1 });
    expect(api.memoryMarkSeen).toHaveBeenCalledWith({ projectId: 'p1' });
  });
});
