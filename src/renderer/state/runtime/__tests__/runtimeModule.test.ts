import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  mockSnapshots,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import '@renderer/state/runtime';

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

async function freshStores() {
  vi.resetModules();
  const rt = await import('@renderer/state/runtime');
  const projects = await import('@renderer/state/projects');
  const settings = await import('@renderer/state/settings');
  const platform = await import('@renderer/platform');
  return {
    bus: platform.bus,
    useRuntime: rt.useRuntime,
    init: rt.runtimeModule.init,
    useProjects: projects.useProjects,
    useSettings: settings.useSettings,
    onActivityTransitions: rt.onActivityTransitions,
  };
}

describe('runtimeModule — activity', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    vi.useFakeTimers();
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => {
    vi.useRealTimers();
    resetWindow();
  });

  it('stores the latest activity snapshot', async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    bus.emit('pty:activity', { a: { state: 'busy' } } as never);
    expect(useRuntime.getState().taskActivity).toEqual({ a: { state: 'busy' } });
    cleanup();
  });

  it('marks a finished task unseen unless it is the active one', async () => {
    const { bus, useProjects, useSettings, init } = await freshStores();
    useProjects.setState({ activeTaskId: 'active' });
    const setUnseenTaskIds = vi.fn();
    useSettings.setState({ setUnseenTaskIds } as never);
    const cleanup = runInit(init);

    const push = (state: string) =>
      bus.emit('pty:activity', { x: { state }, active: { state } } as never);
    push('idle');
    push('busy');
    vi.advanceTimersByTime(4000); // past the shortest turn that counts
    push('idle');

    expect(setUnseenTaskIds).toHaveBeenCalledTimes(1);
    const update = setUnseenTaskIds.mock.calls[0]![0] as (prev: Set<string>) => Set<string>;
    expect([...update(new Set(['y']))]).toEqual(['y', 'x']);
    cleanup();
  });

  it('tells its listeners each push that moved a task, and not the first read', async () => {
    api['events:snapshot'] = mockSnapshots({ 'pty:activity': { x: { state: 'idle' } } });
    const { bus, onActivityTransitions, init } = await freshStores();
    const heard = vi.fn();
    const off = onActivityTransitions(heard);
    const cleanup = runInit(init);
    await vi.runAllTimersAsync();
    expect(heard).not.toHaveBeenCalled();

    bus.emit('pty:activity', { x: { state: 'busy' } } as never);
    expect(heard).toHaveBeenCalledWith({ finished: [], started: ['x'] });
    bus.emit('pty:activity', { x: { state: 'busy' } } as never);
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    cleanup();
  });
});

describe('runtimeModule — snapshots', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  afterEach(() => resetWindow());

  it('fills each whole-state event from its snapshot on boot', async () => {
    const limit = { default: { limit: null, resetsAt: 0, hitAt: 1 } };
    const rateLimits = {
      default: { limits: { sevenDay: { usedPercentage: 40, resetsAt: 9 } }, heardAt: 1, login: 0 },
    };
    api = makeElectronApiMock({
      'events:snapshot': mockSnapshots({
        'pty:activity': { a: { state: 'busy' } },
        'pty:statusLine': { a: { model: 'Opus', contextUsage: null, updatedAt: 1 } },
        'claude:billing': { a: 'api' },
        'usage:limit': limit,
        'usage:rateLimits': rateLimits,
      }),
    });
    installWindow(api);
    const { useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    await vi.waitFor(() => expect(useRuntime.getState().limitHits).toEqual(limit));

    const s = useRuntime.getState();
    expect(s.taskActivity).toEqual({ a: { state: 'busy' } });
    expect(s.statusLine.a?.model).toBe('Opus');
    expect(s.billing).toEqual({ a: 'api' });
    expect(s.limitHits).toEqual(limit);
    expect(s.limitReadings).toEqual(rateLimits);
    expect(api['events:snapshot'].mock.calls.map(([channel]) => channel).sort()).toEqual([
      'claude:billing',
      'pty:activity',
      'pty:statusLine',
      'usage:limit',
      'usage:rateLimits',
    ]);
    cleanup();
  });
  it('leaves the store as it was and only logs when a snapshot fails', async () => {
    const { toast } = await import('@renderer/platform');
    vi.mocked(toast.error).mockClear();
    const fault = vi.spyOn(console, 'error').mockImplementation(() => {});
    api = makeElectronApiMock();
    api['events:snapshot'].mockRejectedValue(new Error('main went away'));
    installWindow(api);
    const { useRuntime, init } = await freshStores();
    const before = useRuntime.getState();
    const cleanup = runInit(init);
    await vi.waitFor(() => expect(fault).toHaveBeenCalledTimes(5));

    const s = useRuntime.getState();
    expect(s.taskActivity).toBe(before.taskActivity);
    expect(s.statusLine).toBe(before.statusLine);
    expect(s.billing).toBe(before.billing);
    expect(s.limitHits).toEqual({});
    expect(fault.mock.calls.map(([message]) => message).sort()).toEqual([
      '[fault] [runtime.snapshot] claude:billing: the first read failed',
      '[fault] [runtime.snapshot] pty:activity: the first read failed',
      '[fault] [runtime.snapshot] pty:statusLine: the first read failed',
      '[fault] [runtime.snapshot] usage:limit: the first read failed',
      '[fault] [runtime.snapshot] usage:rateLimits: the first read failed',
    ]);
    expect(toast.error).not.toHaveBeenCalled();
    cleanup();
    fault.mockRestore();
  });
});

describe('runtimeModule — structural sharing', () => {
  beforeEach(() => installWindow(makeElectronApiMock()));
  afterEach(() => resetWindow());

  it("keeps an unchanged task's activity entry, and the map when nothing changed", async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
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
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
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
    expect(second.limitReadings).toEqual({});
    cleanup();
  });
});

const weekly = (usedPercentage: number) => ({
  sevenDay: { usedPercentage, resetsAt: 1_800_000_000 + 90 * 3600 },
});
const reading = (usedPercentage: number, login = 0) => ({
  limits: weekly(usedPercentage),
  heardAt: 1_800_000_000_000,
  login,
});

describe('runtimeModule — limits', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    installWindow(makeElectronApiMock());
  });
  afterEach(() => {
    vi.useRealTimers();
    resetWindow();
  });

  const line = (usedPercentage: number) =>
    ({ a: { rateLimits: weekly(usedPercentage), updatedAt: 1 } }) as never;

  it("shows main's reading, whatever a session's own line says", async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    const usage = () => useRuntime.getState().limitUsage.default;
    bus.emit('usage:rateLimits', { default: reading(2) });
    bus.emit('pty:statusLine', line(81));
    expect(usage()?.shown).toEqual(weekly(2));
    bus.emit('usage:rateLimits', {});
    expect(usage()).toBeUndefined();
    cleanup();
  });

  it('shows the limit one account is at as full, and no other', async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    bus.emit('usage:rateLimits', { default: reading(97), work: reading(40, 1) });
    bus.emit('usage:limit', { work: { limit: 'sevenDay', resetsAt: 0, hitAt: 1 } });
    const { limitUsage, limitReadings } = useRuntime.getState();
    expect(limitUsage.default?.shown).toEqual(weekly(97));
    expect(limitUsage.work?.shown?.sevenDay).toMatchObject({ usedPercentage: 100, reached: true });
    expect(limitReadings.work?.limits).toEqual(weekly(40));
    cleanup();
  });

  it('slows the pace while status lines come and the reading stays the same', async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    const perHour = (id = 'default') =>
      useRuntime.getState().limitUsage[id]?.paces.sevenDay?.perHour;
    bus.emit('usage:rateLimits', { default: reading(9), work: reading(50, 1) });
    bus.emit('usage:rateLimits', { default: reading(10), work: reading(50, 1) });
    vi.advanceTimersByTime(10 * 60_000);
    bus.emit('usage:rateLimits', { default: reading(12), work: reading(50, 1) });
    expect(perHour()).toBeCloseTo(12);
    expect(perHour('work')).toBeNull();
    vi.advanceTimersByTime(10 * 60_000);
    bus.emit('pty:statusLine', line(12));
    expect(perHour()).toBeCloseTo(6);
    cleanup();
  });

  it("runs no pace from one login's figures to another's", async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    for (const next of [reading(9), reading(10), reading(60, 1)]) {
      bus.emit('usage:rateLimits', { default: next });
      vi.advanceTimersByTime(10 * 60_000);
    }
    bus.emit('usage:rateLimits', { default: reading(61, 1) });
    expect(useRuntime.getState().limitUsage.default?.paces.sevenDay?.perHour).toBeNull();
    cleanup();
  });
});

describe("runtimeModule — the reading of Dash's last run", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetWindow();
  });

  it('is no start for a pace, though status lines come while it stands', async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    installWindow(
      makeElectronApiMock({
        'events:snapshot': mockSnapshots({ 'usage:rateLimits': { default: reading(30) } }),
      }),
    );
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);
    const perHour = () => useRuntime.getState().limitUsage.default?.paces.sevenDay?.perHour;
    await vi.advanceTimersByTimeAsync(0);
    expect(useRuntime.getState().limitReadings.default).toEqual(reading(30));

    bus.emit('pty:statusLine', { a: { updatedAt: 1 } } as never);
    vi.advanceTimersByTime(6 * 60_000);
    bus.emit('usage:rateLimits', { default: reading(60) });
    expect(perHour()).toBeNull();
    vi.advanceTimersByTime(6 * 60_000);
    bus.emit('usage:rateLimits', { default: reading(61) });
    expect(perHour()).toBeCloseTo(10);
    cleanup();
  });
});

describe('runtimeModule — remote control', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    api['pty:getRemoteControlStates'] = vi.fn(() => Promise.resolve({ success: true, data: {} }));
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('adds and removes remote-control states by ptyId', async () => {
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);

    bus.emit('pty:remoteControlChanged', { ptyId: 'p', state: { foo: 1 } } as never);
    expect(useRuntime.getState().remoteControlStates.p).toEqual({ foo: 1 });
    bus.emit('pty:remoteControlChanged', { ptyId: 'p', state: null } as never);
    expect(useRuntime.getState().remoteControlStates.p).toBeUndefined();
    cleanup();
  });

  it('keeps a push that lands before the first read answers', async () => {
    let answer!: (resp: unknown) => void;
    api['pty:getRemoteControlStates'] = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const { bus, useRuntime, init } = await freshStores();
    const cleanup = runInit(init);

    bus.emit('pty:remoteControlChanged', { ptyId: 'a', state: { fresh: 1 } } as never);
    bus.emit('pty:remoteControlChanged', { ptyId: 'gone', state: null } as never);
    answer({ success: true, data: { a: { stale: 1 }, gone: { stale: 1 }, b: { seeded: 1 } } });
    await vi.waitFor(() => expect(useRuntime.getState().remoteControlStates.b).toBeDefined());
    expect(useRuntime.getState().remoteControlStates).toEqual({
      a: { fresh: 1 },
      b: { seeded: 1 },
    });
    cleanup();
  });
});

describe('runtimeModule — cleanup', () => {
  beforeEach(() => installWindow(makeElectronApiMock()));
  afterEach(() => resetWindow());

  it('unsubscribes everything on cleanup', async () => {
    const { bus, init } = await freshStores();
    const cleanup = runInit(init);
    expect(Object.keys(bus.counts())).toEqual(
      expect.arrayContaining([
        'pty:activity',
        'pty:statusLine',
        'usage:limit',
        'usage:rateLimits',
        'pty:remoteControlChanged',
      ]),
    );

    cleanup();
    expect(bus.counts()).toEqual({});
  });
});
