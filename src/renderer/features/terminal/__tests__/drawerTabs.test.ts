import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Tab } from '@shared/drawerTabs';
// Transforms the graph at collection, which no test's timeout bounds.
import '../drawerTabs';

/*
 * A task's drawer tabs as the store holds them: what loads, what refetches,
 * main's change feed held per task, and the shell tab's seed.
 */

const tab = (id: string, kind: Tab['kind'], label = '1'): Tab => ({
  id,
  taskId: 't1',
  kind,
  featureId: null,
  label,
  position: 0,
  createdAt: 0,
});

/** main's drawer-tab rows for one task, as the bridge answers them. */
function makeApi(rows: Tab[] = []) {
  const state = { rows, active: null as string | null, live: [] as string[] };
  return {
    state,
    'drawerTabs:list': vi.fn(async () => ({ success: true, data: [...state.rows] })),
    'drawerTabs:getActive': vi.fn(async () => ({ success: true, data: state.active })),
    'pty:listForTask': vi.fn(async () => ({ success: true, data: [...state.live] })),
    'drawerTabs:add': vi.fn(async (_taskId: string, opts: { id: string; kind: Tab['kind'] }) => {
      state.rows.push(tab(opts.id, opts.kind));
      return { success: true };
    }),
    // main's ensureShell: one synchronous check-and-add.
    'drawerTabs:ensureShell': vi.fn(async (_taskId: string, opts: { id: string }) => {
      if (state.rows.some((t) => t.kind === 'shell')) return { success: true, data: null };
      state.rows.push(tab(opts.id, 'shell'));
      return { success: true, data: state.rows.at(-1) };
    }),
    'drawerTabs:setActive': vi.fn(async () => ({ success: true })),
    'drawerTabs:close': vi.fn(async () => ({ success: true })),
    'watch:hold': vi.fn(async () => ({ success: true })),
    'watch:release': vi.fn(async () => ({ success: true })),
    'service:releaseTab': vi.fn(async () => ({ success: true })),
    on: vi.fn(() => () => {}),
  };
}

let api: ReturnType<typeof makeApi>;
let store: typeof import('../drawerTabs');
let bus: typeof import('@renderer/platform').bus;

beforeEach(async () => {
  vi.useFakeTimers();
  api = makeApi();
  (globalThis as unknown as { window: unknown }).window = { electronAPI: withChannels(api) };
  vi.resetModules();
  store = await import('../drawerTabs');
  ({ bus } = await import('@renderer/platform'));
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => vi.advanceTimersByTimeAsync(0);
/** Hold the resource the way `useResource` does. */
const read = (taskId = 't1') => store.drawerTabs.subscribe(taskId, () => {});

describe('drawerTabs: what loads', () => {
  it("a task's tabs load its rows, active tab and live main-spawned PTYs", async () => {
    api.state.rows = [tab('shell:t1', 'shell'), tab('service:t1:web', 'service', 'web')];
    api.state.active = 'shell:t1';
    api.state.live = ['service:t1:web'];
    read();
    await settle();
    expect(store.drawerTabs.get('t1').data).toEqual({
      tabs: api.state.rows,
      activeTabId: 'shell:t1',
      liveIds: ['service:t1:web'],
    });
    expect(api['pty:listForTask']).toHaveBeenCalledWith('t1', { kinds: ['service'] });
  });

  it('a part main fails to answer keeps what the task had', async () => {
    api.state.rows = [tab('shell:t1', 'shell')];
    api.state.active = 'shell:t1';
    read();
    await settle();
    api['drawerTabs:list'].mockResolvedValueOnce({ success: false } as never);
    api.state.active = null;
    store.drawerTabs.invalidate('t1');
    await settle();
    expect(store.drawerTabs.get('t1').data).toMatchObject({
      tabs: [tab('shell:t1', 'shell')],
      activeTabId: null,
    });
  });
});

describe('drawerTabs: the feed', () => {
  it("holds main's feed once per task however many drawers hold it, and releases it after the last", async () => {
    const a = store.drawerTabsFeed.acquire('t1');
    const b = store.drawerTabsFeed.acquire('t1');
    expect(api['watch:hold']).toHaveBeenCalledTimes(1);
    a();
    await settle();
    expect(api['watch:release']).not.toHaveBeenCalled();
    b();
    await settle();
    expect(api['watch:release']).toHaveBeenCalledWith({ kind: 'drawerTabs', taskId: 't1' });
  });

  it("main's change for the task refetches it; another task's does not", async () => {
    read();
    const release = store.drawerTabsFeed.acquire('t1');
    await settle();
    api['drawerTabs:getActive'].mockClear();
    bus.emit('drawerTabs:changed', { taskId: 't2' });
    await settle();
    expect(api['drawerTabs:getActive']).not.toHaveBeenCalled();
    bus.emit('drawerTabs:changed', { taskId: 't1' });
    await settle();
    expect(api['drawerTabs:getActive']).toHaveBeenCalledTimes(1);
    release();
  });

  it("a service change refetches the task's tabs", async () => {
    read();
    const release = store.drawerTabsFeed.acquire('t1');
    await settle();
    api['drawerTabs:getActive'].mockClear();
    bus.emit('service:changed', { taskId: 't1' });
    await settle();
    expect(api['drawerTabs:getActive']).toHaveBeenCalledTimes(1);
    release();
  });

  it("a service tab's PTY exiting refetches, so its live dot drops; a shell's does not", async () => {
    api.state.rows = [tab('shell:t1', 'shell'), tab('service:t1:web', 'service', 'web')];
    api.state.live = ['service:t1:web'];
    read();
    const release = store.drawerTabsFeed.acquire('t1');
    await settle();
    api.state.live = [];
    bus.emit('pty:exit:shell:t1', { exitCode: 0 });
    await settle();
    expect(store.drawerTabs.get('t1').data?.liveIds).toEqual(['service:t1:web']);
    bus.emit('pty:exit:service:t1:web', { exitCode: 0 });
    await settle();
    expect(store.drawerTabs.get('t1').data?.liveIds).toEqual([]);
    release();
  });

  it('after the release, main’s changes refetch nothing', async () => {
    read();
    store.drawerTabsFeed.acquire('t1')();
    await settle();
    api['drawerTabs:getActive'].mockClear();
    bus.emit('drawerTabs:changed', { taskId: 't1' });
    await settle();
    expect(api['drawerTabs:getActive']).not.toHaveBeenCalled();
  });
});

describe('drawerTabs: the shell seed', () => {
  it('asks main to ensure the task has shell:<task>, labelled 1', async () => {
    const release = store.drawerTabsFeed.acquire('t1');
    await settle();
    expect(api['drawerTabs:ensureShell']).toHaveBeenCalledWith('t1', {
      id: 'shell:t1',
      label: '1',
    });
    expect(api['drawerTabs:add']).not.toHaveBeenCalled();
    release();
  });

  it('tabs seed once per task even when two panes mount', async () => {
    const a = store.drawerTabsFeed.acquire('t1');
    const b = store.drawerTabsFeed.acquire('t1');
    await settle();
    expect(api['drawerTabs:ensureShell']).toHaveBeenCalledTimes(1);
    a();
    b();
  });

  it('two seeds racing (two windows) leave one shell: main checks and adds in one call (#117)', async () => {
    await Promise.all([store.seedShellTab('t1'), store.seedShellTab('t1')]);
    expect(api.state.rows.filter((t) => t.kind === 'shell')).toHaveLength(1);
  });
});

describe('drawerTabs: focus requests', () => {
  it("main's request to surface a tab reaches the task's drawer and makes the tab active", async () => {
    const release = store.drawerTabsFeed.acquire('t1');
    const heard = vi.fn();
    const off = store.onDrawerFocusRequest('t1', heard);
    bus.emit('service:focusTab', { taskId: 't2', tabId: 'service:t2:web', reset: false });
    bus.emit('service:focusTab', { taskId: 't1', tabId: 'service:t1:web', reset: true });
    expect(heard.mock.calls).toEqual([[{ tabId: 'service:t1:web', reset: true }]]);
    expect(api['drawerTabs:setActive'].mock.calls).toEqual([['t1', 'service:t1:web']]);
    off();
    release();
  });

  it('without the feed held, a request does nothing', () => {
    const heard = vi.fn();
    store.onDrawerFocusRequest('t1', heard);
    bus.emit('service:focusTab', { taskId: 't1', tabId: 'service:t1:web', reset: false });
    expect(heard).not.toHaveBeenCalled();
    expect(api['drawerTabs:setActive']).not.toHaveBeenCalled();
  });
});

describe('drawerTabs: actions', () => {
  it('a new shell tab is labelled one past the highest and made active', async () => {
    await store.addShellTab('t1', 'shell:t1:tX', ['1', '3', 'web']);
    expect(api['drawerTabs:add']).toHaveBeenCalledWith('t1', {
      kind: 'shell',
      label: '4',
      id: 'shell:t1:tX',
    });
    expect(api['drawerTabs:setActive']).toHaveBeenCalledWith('t1', 'shell:t1:tX');
  });

  it.each([
    ['the first', [], '1'],
    // Closed "1" of "1", "2": a new tab must not be a second "2".
    ['after a close', ['2'], '3'],
    ['past a service tab', ['web', 'Ports setup', '1'], '2'],
  ])('a new shell tab label, %s', async (_, labels, label) => {
    await store.addShellTab('t1', 'shell:t1:tY', labels);
    expect(api['drawerTabs:add']).toHaveBeenCalledWith('t1', {
      kind: 'shell',
      label,
      id: 'shell:t1:tY',
    });
  });

  it('closing a service tab also releases it from the service runner; a shell does not', () => {
    store.closeDrawerTab('t1', { id: 'shell:t1', kind: 'shell' });
    expect(api['service:releaseTab']).not.toHaveBeenCalled();
    store.closeDrawerTab('t1', { id: 'service:t1:web', kind: 'service' });
    expect(api['drawerTabs:close'].mock.calls).toEqual([['shell:t1'], ['service:t1:web']]);
    expect(api['service:releaseTab']).toHaveBeenCalledWith('t1', 'service:t1:web');
  });
});
