import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc';

// The ports drawer's watch: one per page and task, held by the page that
// asked for it and dropped when that page reloads or goes.

const m = vi.hoisted(() => ({
  liveness: { watchTask: vi.fn(), unwatchTask: vi.fn(), getStates: vi.fn(() => ({})) },
  runtime: { getPortsForTask: vi.fn(), setupTask: vi.fn() },
  ensureConfigWatch: vi.fn(),
  db: { getTask: vi.fn() },
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() }, shell: {} }));
vi.mock('@main/services/ports', () => ({
  WorkspacePortsRuntime: m.runtime,
  portLivenessService: m.liveness,
  ensureWatching: m.ensureConfigWatch,
}));
vi.mock('@main/db', () => ({ DatabaseService: m.db }));

import { ipcMain } from 'electron';
import { registerPortsIpc } from '../portsIpc';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
registerPortsIpc();
const handlers = new Map(
  vi.mocked(ipcMain.handle).mock.calls.map(([ch, fn]) => [ch, fn as Listener]),
);

let nextId = 100;
const page = () => Object.assign(new EventEmitter(), { id: nextId++ });
const invoke = (sender: EventEmitter, channel: InvokeChannel, ...args: unknown[]) =>
  handlers.get(channel)!({ sender }, ...args);

const ports = (...hostPorts: number[]) => hostPorts.map((hostPort) => ({ label: 'x', hostPort }));

let taskN = 0;
let task: string;
beforeEach(() => {
  vi.clearAllMocks();
  // A task of its own per test: the watches are main's, they outlive a test.
  task = `t${++taskN}`;
  m.db.getTask.mockReturnValue({ id: task, path: `/w/${task}` });
  m.runtime.getPortsForTask.mockReturnValue(ports(3000));
  m.runtime.setupTask.mockReturnValue(ports(3000, 3001));
});

describe('ports:watch', () => {
  it("arms the task's liveness and its config watch", async () => {
    expect(await invoke(page(), 'ports:watch', task)).toEqual({ success: true });
    expect(m.liveness.watchTask).toHaveBeenCalledWith(task, [3000]);
    expect(m.ensureConfigWatch).toHaveBeenCalledWith(task, `/w/${task}`);
  });

  it('a second watch from the same page arms nothing more', async () => {
    const p = page();
    await invoke(p, 'ports:watch', task);
    await invoke(p, 'ports:watch', task);
    expect(m.liveness.watchTask).toHaveBeenCalledTimes(1);
  });

  it('ports:unwatch drops the liveness watch', async () => {
    const p = page();
    await invoke(p, 'ports:watch', task);
    expect(await invoke(p, 'ports:unwatch', task)).toEqual({ success: true });
    expect(m.liveness.unwatchTask).toHaveBeenCalledWith(task);
  });

  it('a reload drops the old page’s watch, and the new page arms it once', async () => {
    const p = page();
    await invoke(p, 'ports:watch', task);
    p.emit('did-navigate');
    expect(m.liveness.unwatchTask).toHaveBeenCalledWith(task);
    await invoke(p, 'ports:watch', task);
    await invoke(p, 'ports:unwatch', task);
    expect(m.liveness.watchTask).toHaveBeenCalledTimes(2);
    expect(m.liveness.unwatchTask).toHaveBeenCalledTimes(2);
  });

  it('an unknown task is NOT_FOUND and watches nothing', async () => {
    m.db.getTask.mockReturnValue(undefined);
    expect(await invoke(page(), 'ports:watch', task)).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(m.liveness.watchTask).not.toHaveBeenCalled();
  });
});

describe('the list re-arms the liveness ports only while watched', () => {
  it('ports:list of a watched task probes its current ports', async () => {
    const p = page();
    await invoke(p, 'ports:watch', task);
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
    expect(m.ensureConfigWatch).toHaveBeenCalledWith(task, `/w/${task}`);

    const p = page();
    await invoke(p, 'ports:watch', task);
    await invoke(p, 'ports:refresh', task);
    expect(m.liveness.watchTask).toHaveBeenLastCalledWith(task, [3000, 3001]);
  });
});
