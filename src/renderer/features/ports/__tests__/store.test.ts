import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PortLiveness, PortsServiceRequest, TaskPort } from '@shared/ports';
// Transforms the graph at collection, which no test's timeout bounds.
import '../store';

/*
 * The ports drawer's data: the list, the liveness and the service states as
 * resources keyed by task, and the main-side watch as a ref-counted watch.
 * Events invalidate (or, for liveness, write through); latest wins.
 */

type Store = typeof import('../store');
type Platform = typeof import('@renderer/platform');
let store: Store;
let platform: Platform;

const port = (label: string, hostPort: number, runCommand?: string) =>
  ({ label, hostPort, runCommand }) as unknown as TaskPort;

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const ok = <T>(data: T) => Promise.resolve({ success: true as const, data });

function makeApi() {
  return {
    'service:status': vi.fn((_t: string) =>
      ok({} as Record<string, { ownedTabId: string | null }>),
    ),
    'ports:list': vi.fn((_t: string) => ok([] as TaskPort[])),
    'ports:getLiveness': vi.fn((_t: string) => ok({} as Record<number, PortLiveness>)),
    'watch:hold': vi.fn((_topic: { kind: 'ports'; taskId: string }) => ok(undefined)),
    'watch:release': vi.fn((_topic: { kind: 'ports'; taskId: string }) => ok(undefined)),
    'ports:refresh': vi.fn((_t: string) => ok([] as TaskPort[])),
    'service:run': vi.fn((_req: PortsServiceRequest) => ok<unknown>(undefined)),
    'ports:openUrl': vi.fn((_port: number) => ok<unknown>(undefined)),
    on: vi.fn(() => () => {}),
  };
}

let api: ReturnType<typeof makeApi>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = makeApi();
  (globalThis as unknown as { window: unknown }).window = { electronAPI: withChannels(api) };
  platform = await import('@renderer/platform');
  store = await import('../store');
  stops.push(platform.runInit(store.portsModule.init));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  delete (globalThis as unknown as { window?: unknown }).window;
});

/** A macrotask: the watch's deferred stop, and any IPC answers, have run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

/** Hold a resource's key as `useResource` would. */
function hold(resource: { subscribe(key: string, l: () => void): () => void }, key: string) {
  const off = resource.subscribe(key, () => {});
  stops.push(off);
  return off;
}

const listOf = (taskId: string) => store.portsList.get(taskId).data?.map((p) => p.label);

describe('ports store: the watch', () => {
  it('watch and unwatch pair per task', async () => {
    const release = store.portsWatch.acquire('t1');
    await settle();
    expect(api['watch:hold'].mock.calls).toEqual([[{ kind: 'ports', taskId: 't1' }]]);
    expect(api['watch:release']).not.toHaveBeenCalled();
    release();
    await settle();
    expect(api['watch:release'].mock.calls).toEqual([[{ kind: 'ports', taskId: 't1' }]]);
  });

  it('switching task releases the old watch', async () => {
    const one = store.portsWatch.acquire('t1');
    store.portsWatch.acquire('t2');
    one();
    await settle();
    expect(api['watch:hold'].mock.calls).toEqual([
      [{ kind: 'ports', taskId: 't1' }],
      [{ kind: 'ports', taskId: 't2' }],
    ]);
    expect(api['watch:release'].mock.calls).toEqual([[{ kind: 'ports', taskId: 't1' }]]);
  });

  it('two holders of one task watch it once', async () => {
    const a = store.portsWatch.acquire('t1');
    const b = store.portsWatch.acquire('t1');
    a();
    await settle();
    expect(api['watch:hold']).toHaveBeenCalledTimes(1);
    expect(api['watch:release']).not.toHaveBeenCalled();
    b();
    await settle();
    expect(api['watch:release']).toHaveBeenCalledTimes(1);
  });

  it('a failed watch or unwatch is not thrown at the page', async () => {
    api['watch:hold'].mockResolvedValue({ success: false, error: 'gone' } as never);
    api['watch:release'].mockRejectedValue(new Error('gone'));
    const release = store.portsWatch.acquire('t1');
    await settle();
    release();
    await settle();
  });
});

describe('ports store: list and watch ordering', () => {
  it('the first list arrives even if the watch starts later', async () => {
    const watch = later<{ success: true; data: undefined }>();
    api['watch:hold'].mockReturnValue(watch.promise);
    api['ports:list'].mockReturnValue(ok([port('web', 3000)]));
    store.portsWatch.acquire('t1');
    hold(store.portsList, 't1');
    await settle();
    expect(listOf('t1')).toEqual(['web']);
    watch.resolve({ success: true, data: undefined });
    await settle();
  });

  it('an event between list and watch start is not lost', async () => {
    const watch = later<{ success: true; data: undefined }>();
    api['watch:hold'].mockReturnValue(watch.promise);
    api['ports:list'].mockReturnValue(ok([port('web', 3000)]));
    hold(store.portsList, 't1');
    hold(store.portsLiveness, 't1');
    store.portsWatch.acquire('t1');
    await settle();
    expect(listOf('t1')).toEqual(['web']);

    // The config changed before main was watching: no event reached the page.
    api['ports:list'].mockReturnValue(ok([port('web', 3000), port('api', 4000)]));
    api['ports:getLiveness'].mockReturnValue(ok({ 4000: 'up' as PortLiveness }));
    watch.resolve({ success: true, data: undefined });
    await settle();
    expect(listOf('t1')).toEqual(['web', 'api']);
    expect(store.portsLiveness.get('t1').data).toEqual({ 4000: 'up' });
  });
});

describe('ports store: events', () => {
  it('config, service and liveness events refetch through invalidate, latest wins', async () => {
    hold(store.portsList, 't1');
    hold(store.portsServices, 't1');
    hold(store.portsLiveness, 't1');
    await settle();
    api['ports:list'].mockClear();
    api['service:status'].mockClear();

    // Another task's events touch nothing of t1's.
    platform.bus.emit('ports:configChanged', { taskId: 't2' });
    platform.bus.emit('service:changed', { taskId: 't2' });
    platform.bus.emit('ports:liveness', { taskId: 't2', results: { 1: 'up' } });
    await settle();
    expect(api['ports:list']).not.toHaveBeenCalled();
    expect(api['service:status']).not.toHaveBeenCalled();
    expect(store.portsLiveness.get('t1').data).toEqual({});

    // Two config changes: the first answer lands last and is dropped.
    const stale = later<{ success: true; data: TaskPort[] }>();
    api['ports:list'].mockReturnValueOnce(stale.promise).mockReturnValueOnce(ok([port('new', 2)]));
    api['service:status'].mockReturnValue(ok({ new: { ownedTabId: 'tab' } }));
    platform.bus.emit('ports:configChanged', { taskId: 't1' });
    platform.bus.emit('ports:configChanged', { taskId: 't1' });
    platform.bus.emit('service:changed', { taskId: 't1' });
    platform.bus.emit('ports:liveness', { taskId: 't1', results: { 2: 'up' } });
    await settle();
    stale.resolve({ success: true, data: [port('old', 1)] });
    await settle();
    expect(listOf('t1')).toEqual(['new']);
    expect(store.portsServices.get('t1').data).toEqual({ new: { ownedTabId: 'tab' } });
    expect(store.portsLiveness.get('t1').data).toEqual({ 2: 'up' });
  });

  it('a list never shows another task’s ports', async () => {
    const first = later<{ success: true; data: TaskPort[] }>();
    api['ports:list'].mockReturnValueOnce(first.promise).mockReturnValueOnce(ok([port('t2s', 2)]));
    hold(store.portsList, 't1');
    hold(store.portsList, 't2');
    first.resolve({ success: true, data: [port('t1s', 1)] });
    await settle();
    expect(listOf('t1')).toEqual(['t1s']);
    expect(listOf('t2')).toEqual(['t2s']);
  });

  it('teardown drops every subscription', () => {
    stops.splice(0).forEach((stop) => stop());
    expect(platform.bus.counts()).toEqual({});
  });
});

describe('ports store: refresh', () => {
  it('re-scans through main, flags refreshing meanwhile, and takes the result', async () => {
    hold(store.portsList, 't1');
    await settle();
    const answer = later<{ success: true; data: TaskPort[] }>();
    api['ports:refresh'].mockReturnValue(answer.promise);
    const run = store.refreshPorts('t1');
    expect(store.isRefreshing('t1')).toBe(true);
    answer.resolve({ success: true, data: [port('web', 3000)] });
    await run;
    expect(store.isRefreshing('t1')).toBe(false);
    expect(listOf('t1')).toEqual(['web']);
  });

  it('a second refresh while one runs does nothing', async () => {
    const answer = later<{ success: true; data: TaskPort[] }>();
    api['ports:refresh'].mockReturnValue(answer.promise);
    void store.refreshPorts('t1');
    void store.refreshPorts('t1');
    expect(api['ports:refresh']).toHaveBeenCalledTimes(1);
    answer.resolve({ success: true, data: [] });
    await settle();
  });

  it('a failed scan clears refreshing and keeps the list', async () => {
    api['ports:list'].mockReturnValue(ok([port('web', 3000)]));
    hold(store.portsList, 't1');
    await settle();
    api['ports:refresh'].mockRejectedValue(new Error('x'));
    await store.refreshPorts('t1');
    expect(store.isRefreshing('t1')).toBe(false);
    expect(listOf('t1')).toEqual(['web']);
  });
});

describe('ports store: service actions', () => {
  it('each row and header action asks main to run its op', async () => {
    const web = port('web', 3000, 'pnpm dev');
    await store.startService('t1', web);
    await store.stopService('t1', web);
    store.showServiceLogs('t1', web);
    await store.startAllServices('t1');
    await store.stopAllServices('t1');
    expect(api['service:run'].mock.calls).toEqual([
      [{ taskId: 't1', op: 'start', label: 'web' }],
      [{ taskId: 't1', op: 'stop', label: 'web' }],
      [{ taskId: 't1', op: 'logs', label: 'web' }],
      [{ taskId: 't1', op: 'startAll' }],
      [{ taskId: 't1', op: 'stopAll' }],
    ]);
  });

  it('leaves a refused service op to main’s toast, and says why the browser wouldn’t open', async () => {
    const commands: import('@renderer/platform').ToastCommand[] = [];
    stops.push(platform.attachToastHost((c) => commands.push(c)));
    const refuse = (error: string) => Promise.resolve({ success: false, error }) as never;
    api['service:run'].mockReturnValueOnce(refuse('No run command'));
    api['ports:openUrl'].mockReturnValueOnce(refuse('No browser'));
    await store.startService('t1', port('web', 3000));
    store.openPortInBrowser(3000);
    await settle();
    expect(commands.flatMap((c) => (c.type === 'show' ? [c.toast] : []))).toMatchObject([
      { kind: 'error', title: 'Couldn’t open localhost:3000', description: 'No browser' },
    ]);
  });
});

describe('portsSummary: what counts as up', () => {
  const summary = (
    ports: TaskPort[],
    liveness: Record<number, PortLiveness>,
    owned: Record<string, { ownedTabId: string | null }>,
  ) => store.portsSummary(ports, liveness, owned);

  it('a port is up when Dash owns its PTY or the probe sees it listening', () => {
    const s = summary(
      [port('a', 1, 'run'), port('b', 2, 'run'), port('c', 3)],
      { 2: 'up', 3: 'down' },
      { a: { ownedTabId: 'tab' } },
    );
    expect(s.livenessSummary).toEqual({ up: 2, total: 3 });
    expect(s.anyRunning).toBe(true);
    expect(s.anyRunnable).toBe(true);
    expect(s.allRunnableUp).toBe(true);
  });

  it('Run-all stays on while a runnable port is down; nothing runnable means no Run-all', () => {
    const some = summary([port('a', 1, 'run'), port('b', 2, 'run')], { 1: 'up' }, {});
    expect(some.allRunnableUp).toBe(false);
    const none = summary([port('c', 3)], { 3: 'up' }, {});
    expect(none.anyRunnable).toBe(false);
    expect(none.allRunnableUp).toBe(false);
    expect(none.anyRunning).toBe(true);
  });

  it('an owned tab id of null is not ownership', () => {
    expect(summary([port('a', 1, 'run')], {}, { a: { ownedTabId: null } }).anyRunning).toBe(false);
  });

  it('no ports is no content', () => {
    expect(summary([], {}, {})).toMatchObject({
      livenessSummary: { up: 0, total: 0 },
      anyRunning: false,
    });
  });
});

describe('shownPorts: the list a task switch shows', () => {
  const shown = (over: Record<string, unknown>) =>
    store.shownPorts({
      data: undefined,
      error: undefined,
      status: 'loading',
      stale: false,
      placeholder: false,
      ...over,
    } as never);

  it("while the new task's list loads, the split holds but shows no rows of the old task", () => {
    expect(shown({ data: [port('old', 1)], placeholder: true })).toEqual({
      ports: [],
      hasContent: true,
    });
  });

  it("once the new task's list failed, the old one no longer holds the split", () => {
    expect(
      shown({ data: [port('old', 1)], placeholder: true, status: 'error', error: new Error('x') }),
    ).toEqual({ ports: [], hasContent: false });
  });

  it("the task's own list shows, and an empty one has no content", () => {
    expect(shown({ data: [port('web', 1)], status: 'ready' })).toEqual({
      ports: [port('web', 1)],
      hasContent: true,
    });
    expect(shown({ data: [], status: 'ready' }).hasContent).toBe(false);
  });
});
