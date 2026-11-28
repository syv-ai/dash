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
  setTaskDashAccess: vi.fn(),
  setTaskLaunchOptions: vi.fn(),
  setTaskFavorite: vi.fn(),
  setTaskProtected: vi.fn(),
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
    setTaskDashAccess: mocks.setTaskDashAccess,
    setTaskLaunchOptions: mocks.setTaskLaunchOptions,
    setTaskFavorite: mocks.setTaskFavorite,
    setTaskProtected: mocks.setTaskProtected,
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

const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...args));
};

const validation = { success: false, code: 'VALIDATION' };
const task = { id: 't1', projectId: 'p1', jobId: 'j1' };

const expectNoServiceCall = (): void => {
  for (const fn of Object.values(mocks)) expect(fn).not.toHaveBeenCalled();
};

describe('registerTaskIpc', () => {
  beforeAll(() => registerTaskIpc());

  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.getTask.mockReturnValue(task);
  });

  it('registers exactly the task channels, all as invoke handlers', () => {
    expect(
      vi
        .mocked(ipcMain.handle)
        .mock.calls.map(([ch]) => ch)
        .sort(),
    ).toEqual([
      'claude:bypassAvailability',
      'task:archive',
      'task:create',
      'task:delete',
      'task:lastActive',
      'task:messageAddresses',
      'task:restore',
      'task:setDashAccess',
      'task:setFavorite',
      'task:setLaunchOptions',
      'task:setProtected',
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

  it('task:setDashAccess rejects a malformed argument', async () => {
    expect(await invoke('task:setDashAccess', { taskId: 't1', enabled: 'on' })).toMatchObject(
      validation,
    );
    expectNoServiceCall();
  });

  it('task:setDashAccess delegates to DatabaseService.setTaskDashAccess', async () => {
    expect(await invoke('task:setDashAccess', { taskId: 't1', enabled: true })).toEqual({
      success: true,
      data: task,
    });
    expect(mocks.setTaskDashAccess).toHaveBeenCalledWith('t1', true);
    expect(mocks.emitChanged).toHaveBeenCalledWith('p1');
  });

  it('task:setLaunchOptions rejects a malformed argument', async () => {
    expect(await invoke('task:setLaunchOptions', { effort: 'loud' })).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:setLaunchOptions delegates to DatabaseService.setTaskLaunchOptions', async () => {
    const options = { effort: 'high', addDirs: [], env: {} };
    const input = { taskId: 't1', ...options };
    expect(await invoke('task:setLaunchOptions', input)).toEqual({ success: true, data: task });
    // The parsed options alone: not the task id, nor a key the schema does not know.
    expect(await invoke('task:setLaunchOptions', { ...input, extra: 1 })).toEqual({
      success: true,
      data: task,
    });
    expect(mocks.setTaskLaunchOptions.mock.calls).toEqual([
      ['t1', options],
      ['t1', options],
    ]);
    expect(mocks.emitChanged).toHaveBeenCalledWith('p1');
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

  it('task:setFavorite rejects a malformed argument', async () => {
    expect(await invoke('task:setFavorite', { taskId: 't1' })).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:setFavorite delegates to DatabaseService.setTaskFavorite', async () => {
    expect(await invoke('task:setFavorite', { taskId: 't1', favorite: true })).toEqual({
      success: true,
      data: task,
    });
    expect(mocks.setTaskFavorite).toHaveBeenCalledWith('t1', true);
    expect(mocks.emitChanged).toHaveBeenCalledWith('p1');
  });

  it('task:setProtected rejects a malformed argument', async () => {
    expect(await invoke('task:setProtected', { taskId: 1, protected: true })).toMatchObject(
      validation,
    );
    expectNoServiceCall();
  });

  it('task:setProtected delegates to DatabaseService.setTaskProtected', async () => {
    expect(await invoke('task:setProtected', { taskId: 't1', protected: false })).toEqual({
      success: true,
      data: task,
    });
    expect(mocks.setTaskProtected).toHaveBeenCalledWith('t1', false);
    expect(mocks.emitChanged).toHaveBeenCalledWith('p1');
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
});
