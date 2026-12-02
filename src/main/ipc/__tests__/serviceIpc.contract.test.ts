import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type { TaskPort } from '@shared/types';

const runner = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  logs: vi.fn(),
  startAll: vi.fn(),
  stopAll: vi.fn(),
  status: vi.fn(),
  releaseTab: vi.fn(),
  findPort: vi.fn(),
}));
const getTask = vi.hoisted(() => vi.fn());
const toastRenderer = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/session', () => ({ getServiceRunner: () => runner }));
vi.mock('@main/db', () => ({ DatabaseService: { getTask } }));
vi.mock('@main/utils/toast', () => ({ toastRenderer }));

import { ipcMain } from 'electron';
import { registerServiceIpc } from '../serviceIpc';
import { instrumentIpcHandlers } from '../instrumentIpc';

/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);

const invoke = (channel: string, raw: unknown): Promise<unknown> => {
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, raw));
};

const port: TaskPort = {
  id: 'p1',
  taskId: 't1',
  label: 'web',
  envVar: 'PORT',
  defaultPort: 3000,
  hostPort: 3100,
  source: 'hash',
  runCommand: 'pnpm dev',
  stopCommand: null,
  logsCommand: null,
  cwd: null,
  createdAt: '2026-11-30T00:00:00Z',
  updatedAt: '2026-11-30T00:00:00Z',
};

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };
const notFound = { success: false, code: 'NOT_FOUND', error: expect.any(String) };
const sink = { failure: vi.fn(), exception: vi.fn() };

beforeAll(() => {
  // As main does (ipc/index.ts): the handlers report their failures by their report key.
  instrumentIpcHandlers(ipcMain, sink);
  registerServiceIpc();
});

beforeEach(() => {
  for (const fn of Object.values(runner)) fn.mockReset();
  for (const fn of Object.values(sink)) fn.mockReset();
  toastRenderer.mockReset();
  getTask.mockReset().mockImplementation((id: string) => (id === 't1' ? { id } : undefined));
  runner.findPort.mockImplementation((taskId: string, label: string) =>
    taskId === port.taskId && label === port.label ? port : undefined,
  );
});

describe('service:run', () => {
  for (const op of ['start', 'stop', 'logs'] as const) {
    it(`${op} runs that one service, as main has it`, async () => {
      runner[op].mockResolvedValue({ ok: true });
      expect(await invoke('service:run', { taskId: 't1', op, label: 'web' })).toEqual({
        success: true,
      });
      expect(runner[op]).toHaveBeenCalledWith('t1', port);
    });

    it(`${op} of a service the task doesn't have runs nothing, and says so`, async () => {
      expect(await invoke('service:run', { taskId: 't1', op, label: 'api' })).toEqual(notFound);
      expect(runner[op]).not.toHaveBeenCalled();
      expect(toastRenderer).toHaveBeenCalledWith({
        kind: 'error',
        title: "Couldn't find api",
        description: 'The task has no service named api.',
        key: 'service:api',
      });
    });

    it(`${op} never runs a command the renderer sends`, async () => {
      runner[op].mockResolvedValue({ ok: true });
      const forged = { ...port, runCommand: 'rm -rf ~' };
      await invoke('service:run', { taskId: 't1', op, label: 'web', port: forged });
      expect(runner[op]).toHaveBeenCalledWith('t1', port);
    });

    it(`a failed ${op} answers the runner's message`, async () => {
      runner[op].mockResolvedValue({ ok: false, message: 'web has no run command' });
      expect(await invoke('service:run', { taskId: 't1', op, label: 'web' })).toEqual({
        success: false,
        error: 'web has no run command',
        code: 'UNAVAILABLE',
      });
    });

    it(`${op} without a label runs nothing`, async () => {
      expect(await invoke('service:run', { taskId: 't1', op })).toEqual(validation);
      expect(runner[op]).not.toHaveBeenCalled();
    });
  }

  for (const op of ['startAll', 'stopAll'] as const) {
    it(`${op} runs every service of the task and answers success`, async () => {
      runner[op].mockResolvedValue(undefined);
      expect(await invoke('service:run', { taskId: 't1', op })).toEqual({ success: true });
      expect(runner[op]).toHaveBeenCalledWith('t1');
    });

    it(`${op} of a task Dash doesn't have runs nothing, and says so`, async () => {
      expect(await invoke('service:run', { taskId: 'nope', op })).toEqual(notFound);
      expect(runner[op]).not.toHaveBeenCalled();
      expect(toastRenderer).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'error', title: "Couldn't find the task" }),
      );
    });
  }

  it('a run-all that carries a label still runs all, and no single service', async () => {
    runner.startAll.mockResolvedValue(undefined);
    expect(await invoke('service:run', { taskId: 't1', op: 'startAll', label: 'web' })).toEqual({
      success: true,
    });
    expect(runner.startAll).toHaveBeenCalledWith('t1');
    for (const fn of [runner.start, runner.stop, runner.logs]) expect(fn).not.toHaveBeenCalled();
  });

  it('a failure without a message names its op', async () => {
    runner.stop.mockResolvedValue({ ok: false });
    expect(await invoke('service:run', { taskId: 't1', op: 'stop', label: 'web' })).toEqual({
      success: false,
      error: 'stop failed',
      code: 'UNAVAILABLE',
    });
  });

  it('an unknown op runs nothing', async () => {
    expect(await invoke('service:run', { taskId: 't1', op: 'restart', label: 'web' })).toEqual(
      validation,
    );
    for (const fn of Object.values(runner)) expect(fn).not.toHaveBeenCalled();
  });

  it('reports a failed stop as service:run#stop', async () => {
    runner.stop.mockResolvedValue({ ok: false, message: 'stop command exited 1' });
    await invoke('service:run', { taskId: 't1', op: 'stop', label: 'web' });
    expect(sink.failure).toHaveBeenCalledWith('service:run#stop', 'UNAVAILABLE');
  });
});
