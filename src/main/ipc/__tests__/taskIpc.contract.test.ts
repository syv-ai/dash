import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  delete: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  getTask: vi.fn(),
  updateTask: vi.fn(),
  emitChanged: vi.fn(),
  messageAddresses: vi.fn(),
  sessionLastActiveMs: vi.fn(),
  readBypassAvailability: vi.fn(),
}));

vi.mock('@main/services/tasks/TaskService', () => ({
  TaskService: {
    create: mocks.create,
    delete: mocks.delete,
    archive: mocks.archive,
    restore: mocks.restore,
  },
}));
vi.mock('@main/db/DatabaseService', () => ({
  DatabaseService: {
    getTask: mocks.getTask,
    updateTask: mocks.updateTask,
  },
}));
vi.mock('@main/services/tasks/taskEvents', () => ({
  taskEvents: { emitChanged: mocks.emitChanged },
}));
vi.mock('@main/services/claude/claudeSessionRegistry', () => ({
  messageAddresses: mocks.messageAddresses,
  sessionLastActiveMs: mocks.sessionLastActiveMs,
}));
vi.mock('@main/services/claude/claudeBypassPolicy', () => ({
  readBypassAvailability: mocks.readBypassAvailability,
}));

import { ipcMain } from 'electron';
import { registerTaskIpc } from '../taskIpc';
import { instrumentIpcHandlers } from '../instrumentIpc';

/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);
const sink = { failure: vi.fn(), exception: vi.fn() };

const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => {
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...args));
};

const validation = { success: false, code: 'VALIDATION' };
const task = { id: 't1', projectId: 'p1', jobId: 'j1' };

const expectNoServiceCall = (): void => {
  for (const fn of Object.values(mocks)) expect(fn).not.toHaveBeenCalled();
};

describe('registerTaskIpc', () => {
  beforeAll(() => {
    // As main does (ipc/index.ts): the handlers report their failures by their report key.
    instrumentIpcHandlers(ipcMain, sink);
    registerTaskIpc();
  });

  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    for (const fn of Object.values(sink)) fn.mockReset();
    mocks.getTask.mockReturnValue(task);
  });

  it('registers exactly the task channels, all as invoke handlers', () => {
    expect(registered.mock.calls.map(([ch]) => ch).sort()).toEqual([
      'claude:bypassAvailability',
      'task:archive',
      'task:create',
      'task:delete',
      'task:lastActive',
      'task:messageAddresses',
      'task:restore',
      'task:update',
    ]);
    expect(ipcMain.on).not.toHaveBeenCalled();
  });

  it('task:create rejects a malformed argument', async () => {
    const result = await invoke('task:create', { kind: 'worktree-new-branch', name: '' });
    expect(result).toMatchObject(validation);
    expect((result as { error: string }).error).toMatch(/^Invalid IPC arguments for task:create:/);
    expectNoServiceCall();
  });

  it('task:create delegates to TaskService.create', async () => {
    const input = {
      kind: 'in-place-no-git',
      projectId: 'p1',
      name: 'Fix it',
      permissionMode: 'default',
      model: 'opus',
    };
    mocks.create.mockResolvedValue(task);
    expect(await invoke('task:create', input)).toEqual({ success: true, data: task });
    expect(mocks.create).toHaveBeenCalledWith(input, { startSession: false, source: 'ui' });
  });

  it('task:delete rejects a malformed argument', async () => {
    expect(await invoke('task:delete', 42)).toMatchObject(validation);
    expect(await invoke('task:delete', 't1', { deleteWorktreeDir: 'yes' })).toMatchObject(
      validation,
    );
    expectNoServiceCall();
  });

  it('task:delete delegates to TaskService.delete', async () => {
    mocks.delete.mockResolvedValue(undefined);
    const options = { deleteWorktreeDir: true, deleteLocalBranch: false };
    expect(await invoke('task:delete', 't1', options)).toEqual({ success: true });
    expect(mocks.delete).toHaveBeenCalledWith('t1', options);
    // Missing options become an empty object.
    expect(await invoke('task:delete', 't1')).toEqual({ success: true });
    expect(mocks.delete).toHaveBeenLastCalledWith('t1', {});
  });

  it('task:archive rejects a malformed argument', async () => {
    expect(await invoke('task:archive', undefined)).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:archive delegates to TaskService.archive', async () => {
    mocks.archive.mockResolvedValue(undefined);
    expect(await invoke('task:archive', 't1')).toEqual({ success: true });
    expect(mocks.archive).toHaveBeenCalledWith('t1');
  });

  it('task:restore rejects a malformed argument', async () => {
    expect(await invoke('task:restore', { id: 't1' })).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:restore delegates to TaskService.restore', async () => {
    mocks.restore.mockResolvedValue(undefined);
    expect(await invoke('task:restore', 't1')).toEqual({ success: true });
    expect(mocks.restore).toHaveBeenCalledWith('t1');
  });

  it('claude:bypassAvailability rejects a malformed argument', async () => {
    expect(await invoke('claude:bypassAvailability', '')).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('claude:bypassAvailability delegates to readBypassAvailability', async () => {
    const availability = { available: true };
    mocks.readBypassAvailability.mockResolvedValue(availability);
    expect(await invoke('claude:bypassAvailability', '/repos/dash')).toEqual({
      success: true,
      data: availability,
    });
    expect(mocks.readBypassAvailability).toHaveBeenCalledWith('/repos/dash');
  });

  it('task:lastActive rejects a malformed argument', async () => {
    expect(await invoke('task:lastActive', null)).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:lastActive delegates to sessionLastActiveMs', async () => {
    mocks.sessionLastActiveMs.mockReturnValue(1700000000000);
    expect(await invoke('task:lastActive', 't1')).toEqual({
      success: true,
      data: 1700000000000,
    });
    expect(mocks.getTask).toHaveBeenCalledWith('t1');
    expect(mocks.sessionLastActiveMs).toHaveBeenCalledWith(task);
  });

  it('task:messageAddresses rejects a malformed argument', async () => {
    expect(await invoke('task:messageAddresses', ['t1'])).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:messageAddresses delegates to messageAddresses', async () => {
    const addresses = { socket: '/tmp/dash.sock' };
    mocks.messageAddresses.mockReturnValue(addresses);
    expect(await invoke('task:messageAddresses', 't1')).toEqual({
      success: true,
      data: addresses,
    });
    expect(mocks.getTask).toHaveBeenCalledWith('t1');
    expect(mocks.messageAddresses).toHaveBeenCalledWith('j1');
  });

  describe('task:update', () => {
    const patches = [
      { dashAccess: true },
      { favorite: true },
      { protected: false },
      { launchOptions: { effort: 'high', addDirs: [], env: {} } },
      { favorite: true, protected: true },
    ];
    for (const patch of patches) {
      it(`saves ${Object.keys(patch).join(' and ')} in one update, emits once and returns the task`, async () => {
        expect(await invoke('task:update', { taskId: 't1', patch })).toEqual({
          success: true,
          data: task,
        });
        expect(mocks.updateTask.mock.calls).toEqual([['t1', patch]]);
        expect(mocks.emitChanged.mock.calls).toEqual([['p1']]);
      });
    }

    it('answers NOT_FOUND for an unknown task and writes nothing', async () => {
      mocks.getTask.mockReturnValue(null);
      expect(
        await invoke('task:update', { taskId: 'gone', patch: { favorite: true } }),
      ).toMatchObject({ success: false, code: 'NOT_FOUND' });
      expect(mocks.updateTask).not.toHaveBeenCalled();
      expect(mocks.emitChanged).not.toHaveBeenCalled();
    });

    const malformed: Array<[what: string, input: unknown]> = [
      ['an empty patch', { taskId: 't1', patch: {} }],
      ['an unknown patch key', { taskId: 't1', patch: { favorite: true, pinned: true } }],
      ['an unknown launch option', { taskId: 't1', patch: { launchOptions: { extra: 1 } } }],
      ['an unknown top-level key', { taskId: 't1', patch: { favorite: true }, extra: 1 }],
      ['a flag of the wrong type', { taskId: 't1', patch: { dashAccess: 'on' } }],
      ['a malformed launch option', { taskId: 't1', patch: { launchOptions: { effort: 'loud' } } }],
    ];
    for (const [what, input] of malformed) {
      it(`answers VALIDATION for ${what} and writes nothing`, async () => {
        expect(await invoke('task:update', input)).toMatchObject(validation);
        expect(mocks.updateTask).not.toHaveBeenCalled();
        expect(mocks.emitChanged).not.toHaveBeenCalled();
      });
    }

    it('refuses invalid launch options before writing the favourite beside them', async () => {
      const patch = { favorite: true, launchOptions: { addDirs: ['relative/dir'] } };
      expect(await invoke('task:update', { taskId: 't1', patch })).toMatchObject(validation);
      expect(mocks.updateTask).not.toHaveBeenCalled();
      expect(mocks.emitChanged).not.toHaveBeenCalled();
    });

    it('emits nothing when the write throws', async () => {
      mocks.updateTask.mockImplementation(() => {
        throw new Error('SQLITE_BUSY');
      });
      expect(
        await invoke('task:update', { taskId: 't1', patch: { favorite: true, protected: true } }),
      ).toMatchObject({ success: false });
      expect(mocks.emitChanged).not.toHaveBeenCalled();
    });

    const values = { dashAccess: true, favorite: true, launchOptions: {}, protected: true };
    for (const [key, value] of Object.entries(values)) {
      it(`reports a failed ${key} patch as task:update#${key}`, async () => {
        mocks.getTask.mockReturnValue(null);
        await invoke('task:update', { taskId: 't1', patch: { [key]: value } });
        expect(sink.failure).toHaveBeenCalledWith(`task:update#${key}`, 'NOT_FOUND');
      });
    }

    it('reports a failed two-key patch, or an unknown key, as the bare channel', async () => {
      mocks.getTask.mockReturnValue(null);
      await invoke('task:update', { taskId: 't1', patch: { favorite: true, protected: true } });
      await invoke('task:update', { taskId: 't1', patch: { pinned: true } });
      expect(sink.failure.mock.calls).toEqual([
        ['task:update', 'NOT_FOUND'],
        ['task:update', 'VALIDATION'],
      ]);
    });
  });
});
