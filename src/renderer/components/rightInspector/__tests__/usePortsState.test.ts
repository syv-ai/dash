import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '../../../stores/__tests__/helpers/hookHarness';
import type { TaskPort } from '../../../../shared/types';
import { usePortsState } from '../usePortsState';

vi.mock(
  'react',
  async () => (await import('../../../stores/__tests__/helpers/hookHarness')).fakeReact,
);

type Cb<T> = (payload: T) => void;

const port = (label: string, hostPort: number, runCommand?: string) =>
  ({ label, hostPort, runCommand }) as unknown as TaskPort;

/** A deferred IPC answer, so a test decides when (and in what order) main replies. */
function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function makeApi() {
  const subs = {
    service: new Set<Cb<{ taskId: string }>>(),
    liveness: new Set<Cb<{ taskId: string; results: Record<number, string> }>>(),
    config: new Set<Cb<{ taskId: string }>>(),
  };
  const sub =
    <T>(set: Set<Cb<T>>) =>
    (cb: Cb<T>) => {
      set.add(cb);
      return () => set.delete(cb);
    };
  const ok = <T>(data: T) => Promise.resolve({ success: true, data });
  return {
    subs,
    order: [] as string[],
    portsServiceStatus: vi.fn((_t: string) =>
      ok({} as Record<string, { ownedTabId: string | null }>),
    ),
    portsList: vi.fn((_t: string) => ok([] as TaskPort[])),
    portsLivenessGet: vi.fn((_t: string) => ok({} as Record<number, string>)),
    portsWatchConfig: vi.fn((_t: string) => ok(undefined)),
    portsUnwatch: vi.fn((_t: string) => ok(undefined)),
    portsRefresh: vi.fn((_t: string) => ok([] as TaskPort[])),
    onPortsServiceChanged: vi.fn(sub(subs.service)),
    onPortsLiveness: vi.fn(sub(subs.liveness)),
    onPortsConfigChanged: vi.fn(sub(subs.config)),
  };
}

let api: ReturnType<typeof makeApi>;
let win: EventTarget & { electronAPI: unknown };

beforeEach(() => {
  api = makeApi();
  win = Object.assign(new EventTarget(), { electronAPI: api });
  (globalThis as unknown as { window: unknown }).window = win;
});
afterEach(() => {
  unmountAll();
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const mount = (taskId: string | null) =>
  renderHook((p: { taskId: string | null }) => usePortsState(p.taskId), { taskId });

describe('usePortsState: fetching', () => {
  it('loads the list, then the liveness, and the service states for the task', async () => {
    api.portsList.mockResolvedValue({ success: true, data: [port('web', 3000)] });
    api.portsLivenessGet.mockResolvedValue({ success: true, data: { 3000: 'up' } });
    api.portsServiceStatus.mockResolvedValue({
      success: true,
      data: { web: { ownedTabId: 'tab1' } },
    });
    const h = mount('t1');
    await settle();
    expect(api.portsList).toHaveBeenCalledWith('t1');
    expect(api.portsLivenessGet).toHaveBeenCalledWith('t1');
    expect(api.portsServiceStatus).toHaveBeenCalledWith('t1');
    expect(h.result.ports.map((p) => p.label)).toEqual(['web']);
    expect(h.result.liveness).toEqual({ 3000: 'up' });
    expect(h.result.serviceStates).toEqual({ web: { ownedTabId: 'tab1' } });
    expect(h.result.hasContent).toBe(true);
  });

  it('asks for the liveness only after the list has answered', async () => {
    const list = later<{ success: boolean; data: TaskPort[] }>();
    api.portsList.mockReturnValue(list.promise);
    mount('t1');
    await settle();
    expect(api.portsLivenessGet).not.toHaveBeenCalled();
    list.resolve({ success: true, data: [] });
    await settle();
    expect(api.portsLivenessGet).toHaveBeenCalledWith('t1');
  });

  it('with no task it fetches nothing and is empty', async () => {
    const h = mount(null);
    await settle();
    expect(api.portsList).not.toHaveBeenCalled();
    expect(api.portsWatchConfig).not.toHaveBeenCalled();
    expect(h.result.hasContent).toBe(false);
    expect(h.result.livenessSummary).toEqual({ up: 0, total: 0 });
  });

  it('a failed fetch leaves the state as it was', async () => {
    api.portsList.mockResolvedValue({ success: false, error: 'x' } as never);
    api.portsServiceStatus.mockResolvedValue({ success: false, error: 'x' } as never);
    const h = mount('t1');
    await settle();
    expect(h.result.ports).toEqual([]);
    expect(h.result.serviceStates).toEqual({});
  });
});

describe('usePortsState: the config watch', () => {
  it('watch and unwatch pair per task: arming on mount, releasing on unmount', async () => {
    const h = mount('t1');
    expect(api.portsWatchConfig).toHaveBeenCalledWith('t1');
    expect(api.portsUnwatch).not.toHaveBeenCalled();
    h.unmount();
    expect(api.portsUnwatch).toHaveBeenCalledWith('t1');
  });

  it('switching task releases the old watch and arms the new one', async () => {
    const h = mount('t1');
    h.rerender({ taskId: 't2' });
    expect(api.portsUnwatch.mock.calls).toEqual([['t1']]);
    expect(api.portsWatchConfig.mock.calls).toEqual([['t1'], ['t2']]);
  });

  it('Today: going to no task releases the watch, but the unwatch lives in the list effect, not the watch effect', async () => {
    const h = mount('t1');
    h.rerender({ taskId: null });
    expect(api.portsUnwatch).toHaveBeenCalledWith('t1');
    expect(api.portsWatchConfig).toHaveBeenCalledTimes(1);
  });

  it('a re-render with the same task neither re-arms nor releases', async () => {
    const h = mount('t1');
    h.rerender({ taskId: 't1' });
    expect(api.portsWatchConfig).toHaveBeenCalledTimes(1);
    expect(api.portsUnwatch).not.toHaveBeenCalled();
  });

  it('a rejected watch or unwatch is swallowed', async () => {
    api.portsWatchConfig.mockRejectedValue(new Error('gone'));
    api.portsUnwatch.mockRejectedValue(new Error('gone'));
    const h = mount('t1');
    h.unmount();
    await settle();
  });
});

describe('usePortsState: events', () => {
  it("config, service and liveness events for the task refetch or update; another task's are ignored", async () => {
    const h = mount('t1');
    await settle();
    api.portsList.mockClear();
    api.portsServiceStatus.mockClear();

    for (const cb of api.subs.config) cb({ taskId: 't2' });
    for (const cb of api.subs.service) cb({ taskId: 't2' });
    for (const cb of api.subs.liveness) cb({ taskId: 't2', results: { 1: 'up' } });
    await settle();
    expect(api.portsList).not.toHaveBeenCalled();
    expect(api.portsServiceStatus).not.toHaveBeenCalled();
    expect(h.result.liveness).toEqual({});

    api.portsList.mockResolvedValue({ success: true, data: [port('api', 4000)] });
    for (const cb of api.subs.config) cb({ taskId: 't1' });
    for (const cb of api.subs.service) cb({ taskId: 't1' });
    for (const cb of api.subs.liveness) cb({ taskId: 't1', results: { 4000: 'up' } });
    await settle();
    expect(api.portsList).toHaveBeenCalledWith('t1');
    expect(api.portsServiceStatus).toHaveBeenCalledWith('t1');
    expect(h.result.ports.map((p) => p.label)).toEqual(['api']);
    expect(h.result.liveness).toEqual({ 4000: 'up' });
  });

  it('the window invalidate event refetches the list for its task', async () => {
    mount('t1');
    await settle();
    api.portsList.mockClear();
    win.dispatchEvent(new CustomEvent('dash:ports:invalidate', { detail: { taskId: 't2' } }));
    win.dispatchEvent(new CustomEvent('dash:ports:invalidate', { detail: { taskId: 't1' } }));
    expect(api.portsList.mock.calls).toEqual([['t1']]);
  });

  it('unmount drops every subscription', async () => {
    const h = mount('t1');
    h.unmount();
    expect(api.subs.config.size + api.subs.service.size + api.subs.liveness.size).toBe(0);
    win.dispatchEvent(new CustomEvent('dash:ports:invalidate', { detail: { taskId: 't1' } }));
    expect(api.portsList).toHaveBeenCalledTimes(1);
  });

  it("a list from the previous task's first load is dropped after a switch", async () => {
    const first = later<{ success: boolean; data: TaskPort[] }>();
    api.portsList.mockReturnValueOnce(first.promise);
    const h = mount('t1');
    h.rerender({ taskId: 't2' });
    await settle();
    first.resolve({ success: true, data: [port('old', 1)] });
    await settle();
    expect(h.result.ports.map((p) => p.label)).not.toContain('old');
  });

  it("Today: a config refetch for the previous task that lands after a switch overwrites the new task's list", async () => {
    const h = mount('t1');
    await settle();
    const stale = later<{ success: boolean; data: TaskPort[] }>();
    api.portsList.mockReturnValueOnce(stale.promise);
    for (const cb of api.subs.config) cb({ taskId: 't1' });
    api.portsList.mockResolvedValue({ success: true, data: [port('new', 2)] });
    h.rerender({ taskId: 't2' });
    await settle();
    expect(h.result.ports.map((p) => p.label)).toEqual(['new']);
    stale.resolve({ success: true, data: [port('old', 1)] });
    await settle();
    expect(h.result.ports.map((p) => p.label)).toEqual(['old']);
  });
});

describe('usePortsState: refresh', () => {
  it('re-scans through main, flags refreshing meanwhile, and takes the result', async () => {
    const answer = later<{ success: boolean; data: TaskPort[] }>();
    api.portsRefresh.mockReturnValue(answer.promise);
    const h = mount('t1');
    await settle();
    const run = h.result.refresh();
    expect(h.result.refreshing).toBe(true);
    answer.resolve({ success: true, data: [port('web', 3000)] });
    await run;
    expect(h.result.refreshing).toBe(false);
    expect(h.result.ports.map((p) => p.label)).toEqual(['web']);
  });

  it('a second refresh while one runs does nothing', async () => {
    const answer = later<{ success: boolean; data: TaskPort[] }>();
    api.portsRefresh.mockReturnValue(answer.promise);
    const h = mount('t1');
    void h.result.refresh();
    void h.result.refresh();
    expect(api.portsRefresh).toHaveBeenCalledTimes(1);
    answer.resolve({ success: true, data: [] });
    await settle();
  });

  it('clears refreshing even when the scan throws', async () => {
    api.portsRefresh.mockRejectedValue(new Error('x'));
    const h = mount('t1');
    await expect(h.result.refresh()).rejects.toThrow('x');
    expect(h.result.refreshing).toBe(false);
  });

  it('does nothing with no task', async () => {
    const h = mount(null);
    await h.result.refresh();
    expect(api.portsRefresh).not.toHaveBeenCalled();
  });
});

describe('usePortsState: what counts as up', () => {
  async function stateWith(
    ports: TaskPort[],
    liveness: Record<number, string>,
    owned: Record<string, { ownedTabId: string | null }>,
  ) {
    api.portsList.mockResolvedValue({ success: true, data: ports });
    api.portsLivenessGet.mockResolvedValue({ success: true, data: liveness });
    api.portsServiceStatus.mockResolvedValue({ success: true, data: owned });
    const h = mount('t1');
    await settle();
    return h.result;
  }

  it('a port is up when Dash owns its PTY or the probe sees it listening', async () => {
    const s = await stateWith(
      [port('a', 1, 'run'), port('b', 2, 'run'), port('c', 3)],
      { 2: 'up', 3: 'down' },
      { a: { ownedTabId: 'tab' } },
    );
    expect(s.livenessSummary).toEqual({ up: 2, total: 3 });
    expect(s.anyRunning).toBe(true);
    expect(s.anyRunnable).toBe(true);
    expect(s.allRunnableUp).toBe(true);
  });

  it('Run-all stays on while a runnable port is down; nothing runnable means no Run-all', async () => {
    const some = await stateWith([port('a', 1, 'run'), port('b', 2, 'run')], { 1: 'up' }, {});
    expect(some.allRunnableUp).toBe(false);
    const none = await stateWith([port('c', 3)], { 3: 'up' }, {});
    expect(none.anyRunnable).toBe(false);
    expect(none.allRunnableUp).toBe(false);
    expect(none.anyRunning).toBe(true);
  });

  it('an owned tab id of null is not ownership', async () => {
    const s = await stateWith([port('a', 1, 'run')], {}, { a: { ownedTabId: null } });
    expect(s.anyRunning).toBe(false);
  });
});
