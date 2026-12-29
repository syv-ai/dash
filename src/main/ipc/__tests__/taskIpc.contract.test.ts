import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  delete: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  update: vi.fn(),
  getTask: vi.fn(),
  getProject: vi.fn(),
  messageAddresses: vi.fn(),
  sessionsLastActiveMs: vi.fn(),
  getTasks: vi.fn(),
  reorderTasks: vi.fn(),
  readLinkedItems: vi.fn(),
  invocation: vi.fn(),
}));

vi.mock('@main/services/tasks/taskLifecycle', () => ({
  createTask: mocks.create,
  deleteTask: mocks.delete,
  archiveTask: mocks.archive,
  restoreTask: mocks.restore,
  updateTask: mocks.update,
}));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getTask: mocks.getTask,
    getProject: mocks.getProject,
    getTasks: mocks.getTasks,
    reorderTasks: mocks.reorderTasks,
  },
}));
const control = vi.hoisted(() => ({ supported: true }));
vi.mock('@main/utils/controlSupport', () => ({ isControlSupported: () => control.supported }));
vi.mock('@main/services/forge', () => ({ readLinkedItems: mocks.readLinkedItems }));
vi.mock('@main/services/claude/claudeSessionRegistry', () => ({
  liveSessions: () => (task: { jobId: string }) => ({ sessionId: `live-${task.jobId}` }),
  messageAddresses: mocks.messageAddresses,
}));
vi.mock('@main/services/session', () => ({
  taskSessionService: { invocation: mocks.invocation },
}));
vi.mock('@main/services/claude/taskTranscripts', () => ({
  sessionsLastActiveMs: mocks.sessionsLastActiveMs,
}));

import { HIDEABLE_TABS } from '@shared/sidebarTabs';
import { ipcMain } from 'electron';
import { registerTaskIpc } from '../taskIpc';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { IpcError } from '@main/utils/errors';

/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);
const sink = { failure: vi.fn(), exception: vi.fn() };

const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => {
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...args));
};

const reopenAll = vi.fn();

const validation = { success: false, code: 'VALIDATION' };
const task = { id: 't1', projectId: 'p1', jobId: 'j1' };
const created = { task, session: 'deferred' };

const expectNoServiceCall = (): void => {
  for (const fn of Object.values(mocks)) expect(fn).not.toHaveBeenCalled();
};

describe('registerTaskIpc', () => {
  beforeAll(() => {
    // As main does (ipc/index.ts): the handlers report their failures by their report key.
    instrumentIpcHandlers(ipcMain, sink);
    registerTaskIpc({ conversations: { reopenAll } });
  });

  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    for (const fn of Object.values(sink)) fn.mockReset();
    mocks.getTask.mockReturnValue(task);
  });

  it('registers exactly the task channels, all as invoke handlers', () => {
    expect(registered.mock.calls.map(([ch]) => ch).sort()).toEqual([
      'task:archive',
      'task:create',
      'task:delete',
      'task:dropPendingPrompt',
      'task:invocation',
      'task:lastActive',
      'task:list',
      'task:messageAddresses',
      'task:moveConversation',
      'task:orchestrator',
      'task:reorder',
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

  it('task:create delegates to createTask', async () => {
    const input = {
      kind: 'in-place-no-git',
      projectId: 'p1',
      name: 'Fix it',
      permissionMode: 'default',
      model: 'opus',
    };
    mocks.create.mockResolvedValue(created);
    expect(await invoke('task:create', input)).toEqual({
      success: true,
      data: { ...created, unread: [], refused: [] },
    });
    expect(mocks.create).toHaveBeenCalledWith(input, { startSession: false, source: 'ui' });
  });

  it("task:create links the work items main reads again, not the renderer's copies, naming those it couldn't", async () => {
    const project = { id: 'p1', path: '/r', gitRemote: 'https://dev.azure.com/o/p/_git/r' };
    const sent = { provider: 'ado', id: 9, title: 'Story', url: 'u', type: 'Task', state: 'New' };
    const read = { ...sent, description: '**Why**' };
    const input = {
      kind: 'in-place-no-git',
      projectId: 'p1',
      name: 'Fix it',
      permissionMode: 'default',
      model: 'opus',
      linkedItems: [sent],
    };
    mocks.getProject.mockReturnValue(project);
    mocks.readLinkedItems.mockResolvedValue({ items: [read], unread: [3], refused: [4] });
    mocks.create.mockResolvedValue(created);
    expect(await invoke('task:create', input)).toEqual({
      success: true,
      data: { ...created, unread: [3], refused: [4] },
    });
    expect(mocks.readLinkedItems).toHaveBeenCalledWith(project, [sent]);
    expect(mocks.create).toHaveBeenCalledWith(
      { ...input, linkedItems: [read] },
      { startSession: false, source: 'ui' },
    );
  });

  it('task:create links nothing when main left out every work item', async () => {
    const sent = { provider: 'ado', id: 9, title: 'Story', url: 'u', type: 'Task', state: 'New' };
    const input = {
      kind: 'in-place-no-git',
      projectId: 'p1',
      name: 'Fix it',
      permissionMode: 'default',
      model: 'opus',
      linkedItems: [sent],
    };
    mocks.getProject.mockReturnValue({ id: 'p1', path: '/r', gitRemote: null });
    mocks.readLinkedItems.mockResolvedValue({ items: [], unread: [], refused: [9] });
    mocks.create.mockResolvedValue(created);
    await invoke('task:create', input);
    expect(mocks.create.mock.calls[0]![0].linkedItems).toBeUndefined();
  });

  it('task:delete rejects a malformed argument', async () => {
    expect(await invoke('task:delete', 42)).toMatchObject(validation);
    expect(await invoke('task:delete', 't1', { deleteWorktreeDir: 'yes' })).toMatchObject(
      validation,
    );
    expectNoServiceCall();
  });

  it('task:delete delegates to deleteTask', async () => {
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

  it('task:archive delegates to archiveTask', async () => {
    mocks.archive.mockResolvedValue(undefined);
    const options = { tasksUnder: 'moveOut' };
    expect(await invoke('task:archive', 't1', options)).toEqual({ success: true });
    expect(mocks.archive).toHaveBeenCalledWith('t1', options);
    mocks.archive.mockClear();
    expect(await invoke('task:archive', 't1', { tasksUnder: 'delete' })).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:restore rejects a malformed argument', async () => {
    expect(await invoke('task:restore', { id: 't1' })).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:restore delegates to restoreTask', async () => {
    mocks.restore.mockResolvedValue(undefined);
    expect(await invoke('task:restore', 't1')).toEqual({ success: true });
    expect(mocks.restore).toHaveBeenCalledWith('t1');
  });

  it('task:list and task:reorder reject a malformed argument', async () => {
    expect(await invoke('task:list', 1)).toMatchObject(validation);
    expect(await invoke('task:reorder', 'p1')).toMatchObject(validation);
    expectNoServiceCall();
  });

  it("task:list answers the project's tasks", async () => {
    mocks.getTasks.mockReturnValue([task]);
    expect(await invoke('task:list', 'p1')).toEqual({ success: true, data: [task] });
    expect(mocks.getTasks).toHaveBeenCalledWith('p1');
  });

  it('task:reorder reorders the project it names', async () => {
    expect(await invoke('task:reorder', 'p1', ['t2', 't1'])).toEqual({ success: true });
    expect(mocks.reorderTasks).toHaveBeenCalledWith('p1', ['t2', 't1']);
  });

  it('task:lastActive rejects a malformed argument', async () => {
    expect(await invoke('task:lastActive', 't1')).toMatchObject(validation);
    expectNoServiceCall();
  });

  it('task:lastActive delegates the tasks Dash has to sessionsLastActiveMs', async () => {
    mocks.sessionsLastActiveMs.mockResolvedValue({ t1: 1700000000000 });
    mocks.getTask.mockImplementation((id: string) => (id === 't1' ? task : undefined));
    expect(await invoke('task:lastActive', ['t1', 'gone'])).toEqual({
      success: true,
      data: { t1: 1700000000000 },
    });
    expect(mocks.sessionsLastActiveMs).toHaveBeenCalledWith([task]);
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
    expect(mocks.messageAddresses).toHaveBeenCalledWith({ sessionId: 'live-j1' });
  });

  it("task:invocation reads a known task's command with the drafts given, and refuses another", async () => {
    mocks.invocation.mockResolvedValue(['claude', '--bg']);
    const draft = { extraArgs: '--chrome', appendSystemPrompt: 'Be brief.' };
    expect(await invoke('task:invocation', { taskId: 't1', ...draft })).toEqual({
      success: true,
      data: ['claude', '--bg'],
    });
    expect(mocks.invocation).toHaveBeenCalledExactlyOnceWith('t1', draft);
    mocks.invocation.mockClear();
    mocks.getTask.mockReturnValue(undefined);
    expect(await invoke('task:invocation', { taskId: 'nope' })).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(await invoke('task:invocation', { taskId: 't1', appendSystemPrompt: 7 })).toMatchObject(
      validation,
    );
    expect(mocks.invocation).not.toHaveBeenCalled();
  });

  it('task:orchestrator answers its rows only where the control API runs', async () => {
    const project = { id: 'dash-orchestrator-project' };
    mocks.getProject.mockReturnValue(project);
    expect(await invoke('task:orchestrator')).toEqual({ success: true, data: { project, task } });
    control.supported = false;
    try {
      expect(await invoke('task:orchestrator')).toEqual({ success: true, data: null });
    } finally {
      control.supported = true;
    }
  });

  describe('task:update', () => {
    const patches = [
      { name: 'renamed' },
      { permissionMode: 'acceptEdits' },
      { model: 'opus' },
      { dashAccess: true },
      { favorite: true },
      { protected: false },
      { sidebarTabs: Object.fromEntries(HIDEABLE_TABS.map((tab) => [tab, 'hide'])) },
      { sidebarTabs: { history: null } },
      { launchOptions: { effort: 'high', addDirs: [], env: {} } },
      { favorite: true, protected: true },
    ];
    for (const patch of patches) {
      it(`hands ${Object.keys(patch).join(' and ')} to updateTask and returns the task`, async () => {
        mocks.update.mockReturnValue(task);
        expect(await invoke('task:update', { taskId: 't1', patch })).toEqual({
          success: true,
          data: task,
        });
        expect(mocks.update.mock.calls).toEqual([['t1', patch]]);
      });
    }

    const malformed: Array<[what: string, input: unknown]> = [
      ['an unknown patch key', { taskId: 't1', patch: { favorite: true, pinned: true } }],
      ['an unknown launch option', { taskId: 't1', patch: { launchOptions: { extra: 1 } } }],
      ['an unknown top-level key', { taskId: 't1', patch: { favorite: true }, extra: 1 }],
      ['a flag of the wrong type', { taskId: 't1', patch: { dashAccess: 'on' } }],
      ['a malformed launch option', { taskId: 't1', patch: { launchOptions: { effort: 'loud' } } }],
      ['a tab that can’t be hidden', { taskId: 't1', patch: { sidebarTabs: { files: 'hide' } } }],
      ['a blank name', { taskId: 't1', patch: { name: '  ' } }],
      ['an unknown model', { taskId: 't1', patch: { model: 'gpt' } }],
      ['an unknown permission mode', { taskId: 't1', patch: { permissionMode: 'yolo' } }],
    ];
    for (const [what, input] of malformed) {
      it(`answers VALIDATION for ${what} and writes nothing`, async () => {
        expect(await invoke('task:update', input)).toMatchObject(validation);
        expect(mocks.update).not.toHaveBeenCalled();
      });
    }

    const values = {
      name: 'n',
      permissionMode: 'default',
      model: 'default',
      dashAccess: true,
      favorite: true,
      launchOptions: {},
      protected: true,
      sidebarTabs: {},
      showConversation: null,
    };
    for (const [key, value] of Object.entries(values)) {
      it(`reports a failed ${key} patch as task:update#${key}`, async () => {
        mocks.update.mockImplementation(() => {
          throw new IpcError('No Dash task t1', 'NOT_FOUND');
        });
        await invoke('task:update', { taskId: 't1', patch: { [key]: value } });
        expect(sink.failure).toHaveBeenCalledWith(`task:update#${key}`, 'NOT_FOUND');
      });
    }

    it('reports a failed two-key patch, or an unknown key, as the bare channel', async () => {
      mocks.update.mockImplementation(() => {
        throw new IpcError('No Dash task t1', 'NOT_FOUND');
      });
      await invoke('task:update', { taskId: 't1', patch: { favorite: true, protected: true } });
      await invoke('task:update', { taskId: 't1', patch: { pinned: true } });
      expect(sink.failure.mock.calls).toEqual([
        ['task:update', 'NOT_FOUND'],
        ['task:update', 'VALIDATION'],
      ]);
    });
  });
});
