import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

const pty = vi.hoisted(() => {
  class UntrustedWorkspaceError extends Error {
    constructor(
      message: string,
      readonly root: string,
      readonly kind: 'workspace' | 'addDir' = 'workspace',
    ) {
      super(message);
      this.name = 'UntrustedWorkspaceError';
    }
  }
  return {
    UntrustedWorkspaceError,
    startDirectPty: vi.fn(),
    startPty: vi.fn(),
    startCommandPty: vi.fn(),
    writePty: vi.fn(),
    resizePty: vi.fn(),
    killPty: vi.fn(),
    killPtyAwait: vi.fn(),
    killByOwner: vi.fn(),
    sendRemoteControl: vi.fn(),
    listForTask: vi.fn(),
    setInitialPrompt: vi.fn(),
    restartTaskSession: vi.fn(),
    stopTaskSession: vi.fn(),
    runTrustPrompt: vi.fn(),
  };
});
vi.mock('@main/services/session/ptyManager', () => pty);

const svc = vi.hoisted(() => ({
  setTaskContextPrompt: vi.fn(),
  getSnapshot: vi.fn(),
  saveSnapshot: vi.fn(),
  deleteSnapshot: vi.fn(),
  activityGetAll: vi.fn(),
  usageLimitGet: vi.fn(),
  getAllStatusLine: vi.fn(),
  remoteGetAllStates: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('@main/db/DatabaseService', () => ({
  DatabaseService: { setTaskContextPrompt: svc.setTaskContextPrompt },
}));
vi.mock('@main/services/session/TerminalSnapshotService', () => ({
  terminalSnapshotService: {
    getSnapshot: svc.getSnapshot,
    saveSnapshot: svc.saveSnapshot,
    deleteSnapshot: svc.deleteSnapshot,
  },
}));
vi.mock('@main/services/session/ActivityMonitor', () => ({
  activityMonitor: { getAll: svc.activityGetAll },
}));
vi.mock('@main/services/usage/UsageLimitService', () => ({
  usageLimitService: { get: svc.usageLimitGet },
}));
vi.mock('@main/services/claude/ContextUsageService', () => ({
  contextUsageService: { getAllStatusLine: svc.getAllStatusLine },
}));
vi.mock('@main/services/session/remoteControlService', () => ({
  remoteControlService: { getAllStates: svc.remoteGetAllStates },
}));
vi.mock('@main/services/telemetry/TelemetryService', () => ({
  TelemetryService: { capture: svc.capture },
}));

import { ipcMain } from 'electron';
import { registerPtyIpc } from '../ptyIpc';

const sender = { id: 7 };
const event = { sender } as unknown as Electron.IpcMainInvokeEvent;

// Async, like Electron: a sync throw in a listener becomes a rejected invoke.
async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return call[1](event, ...args);
}

function send(channel: string, ...args: unknown[]): void {
  const call = vi.mocked(ipcMain.on).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  call[1](event as unknown as Electron.IpcMainEvent, ...args);
}

const validation = { success: false, code: 'VALIDATION' };

describe('ptyIpc contract', () => {
  beforeAll(() => registerPtyIpc());

  beforeEach(() => {
    for (const fn of Object.values(pty)) if (vi.isMockFunction(fn)) fn.mockReset();
    for (const fn of Object.values(svc)) fn.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  describe('pty:startDirect', () => {
    const args = {
      id: 't1',
      cwd: '/repo',
      cols: 80,
      rows: 24,
      permissionMode: 'auto',
      isDark: true,
    };

    it('pty:startDirect rejects a malformed argument', async () => {
      expect(await invoke('pty:startDirect', { ...args, cols: '80' })).toMatchObject(validation);
      expect(pty.startDirectPty).not.toHaveBeenCalled();
    });

    it('pty:startDirect delegates to startDirectPty', async () => {
      pty.startDirectPty.mockResolvedValue({ reattached: false });
      expect(await invoke('pty:startDirect', args)).toEqual({
        success: true,
        data: { reattached: false },
      });
      // cwd and permissionMode are read from the DB, not forwarded.
      expect(pty.startDirectPty).toHaveBeenCalledWith({
        id: 't1',
        cols: 80,
        rows: 24,
        isDark: true,
        sender,
      });
      expect(svc.capture).toHaveBeenCalledWith('terminal_started');
    });

    it('pty:startDirect maps an untrusted workspace to UNTRUSTED_WORKSPACE', async () => {
      pty.startDirectPty.mockRejectedValue(new pty.UntrustedWorkspaceError('untrusted', '/repo'));
      expect(await invoke('pty:startDirect', args)).toEqual({
        success: false,
        error: 'untrusted',
        code: 'UNTRUSTED_WORKSPACE',
      });
    });

    it('pty:startDirect maps an untrusted added folder to UNTRUSTED_ADD_DIR with the folder', async () => {
      pty.startDirectPty.mockRejectedValue(
        new pty.UntrustedWorkspaceError('untrusted', '/other', 'addDir'),
      );
      expect(await invoke('pty:startDirect', args)).toEqual({
        success: false,
        error: 'untrusted',
        code: 'UNTRUSTED_ADD_DIR',
        data: { folder: '/other' },
      });
    });
  });

  describe('pty:trustWorkspace', () => {
    it('pty:trustWorkspace rejects a malformed argument', async () => {
      expect(await invoke('pty:trustWorkspace', { id: 't1', cols: 80 })).toMatchObject(validation);
      expect(pty.runTrustPrompt).not.toHaveBeenCalled();
    });

    it('pty:trustWorkspace delegates to runTrustPrompt', async () => {
      pty.runTrustPrompt.mockResolvedValue(true);
      const args = { id: 't1', cols: 80, rows: 24, isDark: false };
      expect(await invoke('pty:trustWorkspace', args)).toEqual({
        success: true,
        data: { trusted: true },
      });
      expect(pty.runTrustPrompt).toHaveBeenCalledWith({ ...args, sender });
    });
  });

  describe('pty:start', () => {
    it('pty:start rejects a malformed argument', async () => {
      expect(await invoke('pty:start', { id: 't1', cols: 80, rows: 24 })).toMatchObject(validation);
      expect(pty.startPty).not.toHaveBeenCalled();
    });

    it('pty:start delegates to startPty', async () => {
      pty.startPty.mockResolvedValue({ pid: 1 });
      const args = { id: 's1', cwd: '/repo', cols: 80, rows: 24 };
      expect(await invoke('pty:start', args)).toEqual({ success: true, data: { pid: 1 } });
      expect(pty.startPty).toHaveBeenCalledWith({ ...args, sender });
    });
  });

  describe('pty:input', () => {
    it('pty:input rejects a malformed argument', () => {
      send('pty:input', { id: 's1', data: 42 });
      expect(pty.writePty).not.toHaveBeenCalled();
    });

    it('pty:input delegates to writePty', () => {
      send('pty:input', { id: 's1', data: 'ls\r' });
      expect(pty.writePty).toHaveBeenCalledWith('s1', 'ls\r');
    });
  });

  describe('pty:resize', () => {
    it('pty:resize rejects a malformed argument', () => {
      send('pty:resize', { id: 's1', cols: 80 });
      expect(pty.resizePty).not.toHaveBeenCalled();
    });

    it('pty:resize delegates to resizePty', () => {
      send('pty:resize', { id: 's1', cols: 100, rows: 30 });
      expect(pty.resizePty).toHaveBeenCalledWith('s1', 100, 30);
    });
  });

  describe('pty:kill', () => {
    it('pty:kill rejects a malformed argument', () => {
      send('pty:kill', 42);
      expect(pty.killPty).not.toHaveBeenCalled();
    });

    it('pty:kill delegates to killPty', () => {
      send('pty:kill', 's1');
      expect(pty.killPty).toHaveBeenCalledWith('s1');
    });
  });

  describe('pty:kill-await', () => {
    it('pty:kill-await rejects a malformed argument', async () => {
      expect(await invoke('pty:kill-await', 42)).toMatchObject(validation);
      expect(pty.killPtyAwait).not.toHaveBeenCalled();
    });

    it('pty:kill-await delegates to killPtyAwait', async () => {
      pty.killPtyAwait.mockResolvedValue(undefined);
      expect(await invoke('pty:kill-await', 's1')).toEqual({ success: true });
      expect(pty.killPtyAwait).toHaveBeenCalledWith('s1');
    });
  });

  describe('pty:stopSession', () => {
    it('pty:stopSession rejects a malformed argument', async () => {
      expect(await invoke('pty:stopSession', 't1', 'nap')).toMatchObject(validation);
      expect(pty.stopTaskSession).not.toHaveBeenCalled();
    });

    it('pty:stopSession delegates to stopTaskSession', async () => {
      pty.stopTaskSession.mockResolvedValue(undefined);
      expect(await invoke('pty:stopSession', 't1', 'auto_sleep')).toEqual({ success: true });
      expect(pty.stopTaskSession).toHaveBeenCalledWith('t1', 'auto_sleep');
    });
  });

  describe('pty:restartSession', () => {
    it('pty:restartSession rejects a malformed argument', async () => {
      expect(await invoke('pty:restartSession', undefined)).toMatchObject(validation);
      expect(pty.restartTaskSession).not.toHaveBeenCalled();
    });

    it('pty:restartSession delegates to restartTaskSession', async () => {
      pty.restartTaskSession.mockResolvedValue(undefined);
      expect(await invoke('pty:restartSession', 't1')).toEqual({ success: true });
      expect(pty.restartTaskSession).toHaveBeenCalledWith('t1');
    });
  });

  describe('pty:snapshot:get', () => {
    it('pty:snapshot:get rejects a malformed argument', async () => {
      expect(await invoke('pty:snapshot:get', { id: 's1' })).toMatchObject(validation);
      expect(svc.getSnapshot).not.toHaveBeenCalled();
    });

    it('pty:snapshot:get delegates to terminalSnapshotService.getSnapshot', async () => {
      svc.getSnapshot.mockResolvedValue({ data: 'buf' });
      expect(await invoke('pty:snapshot:get', 's1')).toEqual({
        success: true,
        data: { data: 'buf' },
      });
      expect(svc.getSnapshot).toHaveBeenCalledWith('s1');
    });
  });

  describe('pty:snapshot:save', () => {
    it('pty:snapshot:save rejects a malformed argument', () => {
      send('pty:snapshot:save', 42, { data: 'buf' });
      expect(svc.saveSnapshot).not.toHaveBeenCalled();
    });

    it('pty:snapshot:save delegates to terminalSnapshotService.saveSnapshot', () => {
      svc.saveSnapshot.mockResolvedValue(undefined);
      const payload = { version: 1, createdAt: '2026-01-01', cols: 80, rows: 24, data: 'x' };
      send('pty:snapshot:save', 's1', { ...payload, extra: true });
      // The parsed snapshot: a key it does not know is dropped.
      expect(svc.saveSnapshot).toHaveBeenCalledWith('s1', payload);
    });

    it('pty:snapshot:save drops a payload that is not a snapshot', () => {
      send('pty:snapshot:save', 's1', { anything: true });
      send('pty:snapshot:save', 's1', { version: 2, createdAt: '', cols: 1, rows: 1, data: '' });
      expect(svc.saveSnapshot).not.toHaveBeenCalled();
    });
  });

  describe('pty:snapshot:clear', () => {
    it('pty:snapshot:clear rejects a malformed argument', async () => {
      expect(await invoke('pty:snapshot:clear', null)).toMatchObject(validation);
      expect(svc.deleteSnapshot).not.toHaveBeenCalled();
    });

    it('pty:snapshot:clear delegates to terminalSnapshotService.deleteSnapshot', async () => {
      svc.deleteSnapshot.mockResolvedValue(undefined);
      expect(await invoke('pty:snapshot:clear', 's1')).toEqual({ success: true });
      expect(svc.deleteSnapshot).toHaveBeenCalledWith('s1');
    });
  });

  describe('pty:writeTaskContext', () => {
    it('pty:writeTaskContext rejects a malformed argument', async () => {
      expect(await invoke('pty:writeTaskContext', { taskId: 't1' })).toMatchObject(validation);
      expect(svc.setTaskContextPrompt).not.toHaveBeenCalled();
    });

    it('pty:writeTaskContext delegates to DatabaseService.setTaskContextPrompt', async () => {
      expect(await invoke('pty:writeTaskContext', { taskId: 't1', prompt: 'ctx' })).toEqual({
        success: true,
      });
      expect(svc.setTaskContextPrompt).toHaveBeenCalledWith('t1', 'ctx');
    });
  });

  describe('pty:setInitialPrompt', () => {
    it('pty:setInitialPrompt rejects a malformed argument', async () => {
      expect(await invoke('pty:setInitialPrompt', { taskId: 1, prompt: 'go' })).toMatchObject(
        validation,
      );
      expect(pty.setInitialPrompt).not.toHaveBeenCalled();
    });

    it('pty:setInitialPrompt delegates to setInitialPrompt', async () => {
      expect(await invoke('pty:setInitialPrompt', { taskId: 't1', prompt: 'go' })).toEqual({
        success: true,
      });
      expect(pty.setInitialPrompt).toHaveBeenCalledWith('t1', 'go');
    });
  });

  // pty:activity:getAll takes no arguments: no malformed test.
  it('pty:activity:getAll delegates to activityMonitor.getAll', async () => {
    svc.activityGetAll.mockReturnValue({ t1: 'busy' });
    expect(await invoke('pty:activity:getAll')).toEqual({ success: true, data: { t1: 'busy' } });
    expect(svc.activityGetAll).toHaveBeenCalledWith();
  });

  describe('pty:remoteControl:enable', () => {
    it('pty:remoteControl:enable rejects a malformed argument', async () => {
      expect(await invoke('pty:remoteControl:enable', 42)).toMatchObject(validation);
      expect(pty.sendRemoteControl).not.toHaveBeenCalled();
    });

    it('pty:remoteControl:enable delegates to sendRemoteControl', async () => {
      expect(await invoke('pty:remoteControl:enable', 't1')).toEqual({ success: true });
      expect(pty.sendRemoteControl).toHaveBeenCalledWith('t1');
    });
  });

  // pty:remoteControl:getAllStates takes no arguments: no malformed test.
  it('pty:remoteControl:getAllStates delegates to remoteControlService.getAllStates', async () => {
    svc.remoteGetAllStates.mockReturnValue({ t1: { enabled: true } });
    expect(await invoke('pty:remoteControl:getAllStates')).toEqual({
      success: true,
      data: { t1: { enabled: true } },
    });
    expect(svc.remoteGetAllStates).toHaveBeenCalledWith();
  });

  // pty:statusLine:getAll takes no arguments: no malformed test.
  it('pty:statusLine:getAll delegates to contextUsageService.getAllStatusLine', async () => {
    svc.getAllStatusLine.mockReturnValue({ t1: { cost: 1 } });
    expect(await invoke('pty:statusLine:getAll')).toEqual({
      success: true,
      data: { t1: { cost: 1 } },
    });
    expect(svc.getAllStatusLine).toHaveBeenCalledWith();
  });

  // pty:usageLimit:get takes no arguments: no malformed test.
  it('pty:usageLimit:get delegates to usageLimitService.get', async () => {
    svc.usageLimitGet.mockReturnValue(null);
    expect(await invoke('pty:usageLimit:get')).toEqual({ success: true, data: null });
    expect(svc.usageLimitGet).toHaveBeenCalledWith();
  });

  describe('pty:listForTask', () => {
    it('pty:listForTask rejects a malformed argument', async () => {
      expect(await invoke('pty:listForTask', 't1', { kinds: ['bogus'] })).toMatchObject(validation);
      expect(await invoke('pty:listForTask', 7)).toMatchObject(validation);
      expect(pty.listForTask).not.toHaveBeenCalled();
    });

    it('pty:listForTask delegates to listForTask', async () => {
      pty.listForTask.mockReturnValue([{ id: 's1' }]);
      const opts = { kinds: ['shell'], featureId: 'f1' };
      expect(await invoke('pty:listForTask', 't1', opts)).toEqual({
        success: true,
        data: [{ id: 's1' }],
      });
      expect(pty.listForTask).toHaveBeenCalledWith('t1', opts);
    });
  });

  describe('pty:startCommand', () => {
    const opts = {
      id: 'svc1',
      command: 'pnpm',
      args: ['dev'],
      cwd: '/repo',
      cols: 80,
      rows: 24,
      env: { PORT: '3000' },
      taskId: 't1',
      featureId: 'f1',
    };

    it('pty:startCommand rejects a malformed argument', async () => {
      expect(await invoke('pty:startCommand', { ...opts, args: 'dev' })).toMatchObject(validation);
      expect(pty.startCommandPty).not.toHaveBeenCalled();
    });

    it('pty:startCommand delegates to startCommandPty', async () => {
      pty.startCommandPty.mockResolvedValue({ pid: 2 });
      expect(await invoke('pty:startCommand', opts)).toEqual({ success: true, data: { pid: 2 } });
      // The sender is passed as `owner`, not `sender`.
      expect(pty.startCommandPty).toHaveBeenCalledWith({ ...opts, owner: sender });
    });
  });
});
