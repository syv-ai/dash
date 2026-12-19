import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvokeChannel as MapChannel } from '@shared/ipc';
import type { InvokeChannel as ContractChannel } from '@shared/ipc/contracts';

// The ports drawer's watch: one per page and task, held by the page that
// asked for it and dropped when that page reloads or goes.

const m = vi.hoisted(() => ({
  liveness: { watchTask: vi.fn(), unwatchTask: vi.fn(), getStates: vi.fn(() => ({})) },
  runtime: { getPortsForTask: vi.fn(), setupTask: vi.fn() },
  watchConfig: vi.fn(),
  db: { getTask: vi.fn() },
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() }, shell: {} }));
vi.mock('@main/services/ports', () => ({
  WorkspacePortsRuntime: m.runtime,
  portLivenessService: m.liveness,
  watchPortsConfig: m.watchConfig,
}));
vi.mock('@main/db', () => ({ DatabaseService: m.db }));

import { ipcMain } from 'electron';
import { createLinkOpener } from '@main/utils/linkOpener';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { portsWatch, registerPortsIpc } from '../portsIpc';
import { registerWatchTopics } from './helpers/watchTopics';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
const registered = vi.mocked(ipcMain.handle);
const sink = { failure: vi.fn(), exception: vi.fn() };
// As main does (ipc/index.ts): the handlers report their failures by their report key.
instrumentIpcHandlers(ipcMain, sink);
// The real opener over recording fakes: what reaches the OS lands in `opened`.
const opened: string[] = [];
registerPortsIpc(
  createLinkOpener({
    openExternal: async (url) => void opened.push(url),
    openPath: async () => '',
    showItemInFolder: () => {},
    appNameForProtocol: () => '',
    realpath: (p) => p,
    platform: 'darwin',
    localHost: 'mymac',
    taskRoot: () => undefined,
    forward: () => {},
    now: Date.now,
  }),
);
registerWatchTopics({ ports: portsWatch });
const handlers = new Map(registered.mock.calls.map(([ch, fn]) => [ch, fn as Listener]));

let nextId = 100;
const page = () => Object.assign(new EventEmitter(), { id: nextId++ });
const invoke = (sender: EventEmitter, channel: MapChannel | ContractChannel, ...args: unknown[]) =>
  handlers.get(channel)!({ sender }, ...args);
const hold = (sender: EventEmitter, taskId: string) =>
  invoke(sender, 'watch:hold', { kind: 'ports', taskId });
const letGo = (sender: EventEmitter, taskId: string) =>
  invoke(sender, 'watch:release', { kind: 'ports', taskId });

const ports = (...hostPorts: number[]) => hostPorts.map((hostPort) => ({ label: 'x', hostPort }));

let taskN = 0;
let task: string;
beforeEach(() => {
  vi.clearAllMocks();
  opened.length = 0;
  // A task of its own per test: the watches are main's, they outlive a test.
  task = `t${++taskN}`;
  m.db.getTask.mockReturnValue({ id: task, path: `/w/${task}` });
  m.runtime.getPortsForTask.mockReturnValue(ports(3000));
  m.runtime.setupTask.mockReturnValue(ports(3000, 3001));
});

describe('a ports hold', () => {
  it("arms the task's liveness and its config watch", async () => {
    expect(await hold(page(), task)).toEqual({ success: true });
    expect(m.liveness.watchTask).toHaveBeenCalledWith(task, [3000]);
    expect(m.watchConfig).toHaveBeenCalledWith(task, `/w/${task}`);
  });

  it('a second watch from the same page arms nothing more', async () => {
    const p = page();
    await hold(p, task);
    await hold(p, task);
    expect(m.liveness.watchTask).toHaveBeenCalledTimes(1);
  });

  it('a release drops the liveness watch', async () => {
    const p = page();
    await hold(p, task);
    expect(await letGo(p, task)).toEqual({ success: true });
    expect(m.liveness.unwatchTask).toHaveBeenCalledWith(task);
  });

  it('a reload drops the old page’s watch, and the new page arms it once', async () => {
    const p = page();
    await hold(p, task);
    p.emit('did-navigate');
    expect(m.liveness.unwatchTask).toHaveBeenCalledWith(task);
    await hold(p, task);
    await letGo(p, task);
    expect(m.liveness.watchTask).toHaveBeenCalledTimes(2);
    expect(m.liveness.unwatchTask).toHaveBeenCalledTimes(2);
  });

  it('an unknown task is NOT_FOUND and watches nothing', async () => {
    m.db.getTask.mockReturnValue(undefined);
    expect(await hold(page(), task)).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(m.liveness.watchTask).not.toHaveBeenCalled();
  });

  it('a failed hold reports as watch:hold#ports', async () => {
    m.db.getTask.mockReturnValue(undefined);
    await hold(page(), task);
    expect(sink.failure).toHaveBeenCalledWith('watch:hold#ports', 'NOT_FOUND');
  });
});

describe('the list re-arms the liveness ports only while watched', () => {
  it('ports:list of a watched task probes its current ports', async () => {
    const p = page();
    await hold(p, task);
    m.runtime.getPortsForTask.mockReturnValue(ports(4000));
    expect(await invoke(p, 'ports:list', task)).toEqual({ success: true, data: ports(4000) });
    expect(m.liveness.watchTask).toHaveBeenLastCalledWith(task, [4000]);
  });

  it('ports:list of an unwatched task starts no probing', async () => {
    await invoke(page(), 'ports:list', task);
    expect(m.liveness.watchTask).not.toHaveBeenCalled();
  });

  it('ports:refresh re-scans, and re-arms only a watched task', async () => {
    expect(await invoke(page(), 'ports:refresh', task)).toEqual({
      success: true,
      data: ports(3000, 3001),
    });
    expect(m.liveness.watchTask).not.toHaveBeenCalled();

    const p = page();
    await hold(p, task);
    await invoke(p, 'ports:refresh', task);
    expect(m.liveness.watchTask).toHaveBeenLastCalledWith(task, [3000, 3001]);
  });
});

describe('ports:openUrl', () => {
  it("opens the port's local page through the link opener", async () => {
    expect(await invoke(page(), 'ports:openUrl', 3000)).toEqual({ success: true });
    expect(opened).toEqual(['http://localhost:3000/']);
  });

  it.each([0, 70000, 3000.5])('refuses %s, which is no port, and opens nothing', async (port) => {
    expect(await invoke(page(), 'ports:openUrl', port)).toMatchObject({
      success: false,
      code: 'VALIDATION',
    });
    expect(opened).toEqual([]);
  });
});
