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
    attach: vi.fn(),
    startPty: vi.fn(),
    paneInput: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    enableRemoteControl: vi.fn(),
    disableRemoteControl: vi.fn(() => ({ panel: true })),
    listForTask: vi.fn(),
    restart: vi.fn(),
    stop: vi.fn(),
    runTrustPrompt: vi.fn(),
  };
});
vi.mock('@main/services/session/TaskSessionService', () => ({
  UntrustedWorkspaceError: pty.UntrustedWorkspaceError,
  taskSessionService: pty,
}));
vi.mock('@main/services/session/PtyRegistry', () => ({ ptyRegistry: pty }));
vi.mock('@main/services/session/shellPty', () => ({ startPty: pty.startPty }));

const svc = vi.hoisted(() => ({
  setTaskContextPrompt: vi.fn(),
  getSnapshot: vi.fn(),
  saveSnapshot: vi.fn(),
  deleteSnapshot: vi.fn(),
  remoteGetAllStates: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: { setTaskContextPrompt: svc.setTaskContextPrompt },
}));
vi.mock('@main/services/session/TerminalSnapshotService', () => ({
  terminalSnapshotService: {
    getSnapshot: svc.getSnapshot,
    saveSnapshot: svc.saveSnapshot,
    deleteSnapshot: svc.deleteSnapshot,
  },
}));
vi.mock('@main/services/session/RemoteControlService', () => ({
  remoteControlService: { getAllStates: svc.remoteGetAllStates },
}));
vi.mock('@main/services/telemetry/TelemetryService', () => ({
  telemetryService: { capture: svc.capture },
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
      cols: 80,
      rows: 24,
      isDark: true,
    };

    it('pty:startDirect rejects a malformed argument', async () => {
      expect(await invoke('pty:startDirect', { ...args, cols: '80' })).toMatchObject(validation);
      expect(pty.attach).not.toHaveBeenCalled();
    });

    it('pty:startDirect delegates to attach', async () => {
      pty.attach.mockResolvedValue({ reattached: false });
      expect(await invoke('pty:startDirect', args)).toEqual({
        success: true,
        data: { reattached: false },
      });
      expect(pty.attach).toHaveBeenCalledWith({
        id: 't1',
        cols: 80,
        rows: 24,
        isDark: true,
        sender,
      });
      expect(svc.capture).toHaveBeenCalledWith('terminal_started');
    });

    it('pty:startDirect maps an untrusted workspace to UNTRUSTED_WORKSPACE', async () => {
      pty.attach.mockRejectedValue(new pty.UntrustedWorkspaceError('untrusted', '/repo'));
      expect(await invoke('pty:startDirect', args)).toEqual({
        success: false,
        error: 'untrusted',
        code: 'UNTRUSTED_WORKSPACE',
      });
    });

    it('pty:startDirect maps an untrusted added folder to UNTRUSTED_ADD_DIR with the folder', async () => {
      pty.attach.mockRejectedValue(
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
      expect(pty.paneInput).not.toHaveBeenCalled();
    });

    it('pty:input delegates to paneInput', () => {
      send('pty:input', { id: 's1', data: 'ls\r' });
      expect(pty.paneInput).toHaveBeenCalledWith('s1', 'ls\r');
    });
  });

  describe('pty:resize', () => {
    it('pty:resize rejects a malformed argument', () => {
      send('pty:resize', { id: 's1', cols: 80 });
      expect(pty.resize).not.toHaveBeenCalled();
    });

    it('pty:resize delegates to resize', () => {
      send('pty:resize', { id: 's1', cols: 100, rows: 30 });
      expect(pty.resize).toHaveBeenCalledWith('s1', 100, 30);
    });
  });

  describe('pty:kill', () => {
    it('pty:kill rejects a malformed argument', async () => {
      expect(await invoke('pty:kill', 42)).toMatchObject(validation);
      expect(pty.kill).not.toHaveBeenCalled();
    });

    it('pty:kill answers only once the kill has settled', async () => {
      let exited!: () => void;
      pty.kill.mockReturnValue(new Promise<void>((r) => (exited = r)));
      let answer: unknown;
      const pending = invoke('pty:kill', 's1').then((a) => (answer = a));
      await new Promise((r) => setImmediate(r));
      expect(pty.kill).toHaveBeenCalledWith('s1');
      expect(answer).toBeUndefined();
      exited();
      await pending;
      expect(answer).toEqual({ success: true });
    });
  });

  describe('pty:stopSession', () => {
    it('pty:stopSession rejects a malformed argument', async () => {
      expect(await invoke('pty:stopSession', 't1', 'nap')).toMatchObject(validation);
      expect(pty.stop).not.toHaveBeenCalled();
    });

    it('pty:stopSession delegates to stop', async () => {
      pty.stop.mockResolvedValue(undefined);
      expect(await invoke('pty:stopSession', 't1', 'auto_sleep')).toEqual({ success: true });
      expect(pty.stop).toHaveBeenCalledWith('t1', 'auto_sleep');
    });
  });

  describe('pty:restartSession', () => {
    it('pty:restartSession rejects a malformed argument', async () => {
      expect(await invoke('pty:restartSession', undefined)).toMatchObject(validation);
      expect(pty.restart).not.toHaveBeenCalled();
    });

    it('pty:restartSession delegates to restart', async () => {
      pty.restart.mockResolvedValue(undefined);
      expect(await invoke('pty:restartSession', 't1')).toEqual({ success: true });
      expect(pty.restart).toHaveBeenCalledWith('t1');
    });
  });

  describe('pty:getSnapshot', () => {
    it('pty:getSnapshot rejects a malformed argument', async () => {
      expect(await invoke('pty:getSnapshot', { id: 's1' })).toMatchObject(validation);
      expect(svc.getSnapshot).not.toHaveBeenCalled();
    });

    it('pty:getSnapshot delegates to terminalSnapshotService.getSnapshot', async () => {
      svc.getSnapshot.mockResolvedValue({ data: 'buf' });
      expect(await invoke('pty:getSnapshot', 's1')).toEqual({
        success: true,
        data: { data: 'buf' },
      });
      expect(svc.getSnapshot).toHaveBeenCalledWith('s1');
    });
  });

  describe('pty:clearSnapshot', () => {
    it('pty:clearSnapshot rejects a malformed argument', async () => {
      expect(await invoke('pty:clearSnapshot', null)).toMatchObject(validation);
      expect(svc.deleteSnapshot).not.toHaveBeenCalled();
    });

    it('pty:clearSnapshot delegates to terminalSnapshotService.deleteSnapshot', async () => {
      svc.deleteSnapshot.mockResolvedValue(undefined);
      expect(await invoke('pty:clearSnapshot', 's1')).toEqual({ success: true });
      expect(svc.deleteSnapshot).toHaveBeenCalledWith('s1');
    });
  });

  describe('pty:enableRemoteControl', () => {
    it('pty:enableRemoteControl rejects a malformed argument', async () => {
      expect(await invoke('pty:enableRemoteControl', 42)).toMatchObject(validation);
      expect(pty.enableRemoteControl).not.toHaveBeenCalled();
    });

    it('pty:enableRemoteControl delegates to enableRemoteControl', async () => {
      expect(await invoke('pty:enableRemoteControl', 't1')).toEqual({ success: true });
      expect(pty.enableRemoteControl).toHaveBeenCalledWith('t1');
    });
  });

  describe('pty:disableRemoteControl', () => {
    it('pty:disableRemoteControl rejects a malformed argument', async () => {
      expect(await invoke('pty:disableRemoteControl', 't1')).toMatchObject(validation);
      expect(pty.disableRemoteControl).not.toHaveBeenCalled();
    });

    it('pty:disableRemoteControl answers whether the session has to disconnect it', async () => {
      expect(await invoke('pty:disableRemoteControl', { taskId: 't1' })).toEqual({
        success: true,
        data: { panel: true },
      });
      expect(pty.disableRemoteControl).toHaveBeenCalledWith('t1');
    });
  });

  // pty:getRemoteControlStates takes no arguments: no malformed test.
  it('pty:getRemoteControlStates delegates to remoteControlService.getAllStates', async () => {
    svc.remoteGetAllStates.mockReturnValue({ t1: { enabled: true } });
    expect(await invoke('pty:getRemoteControlStates')).toEqual({
      success: true,
      data: { t1: { enabled: true } },
    });
    expect(svc.remoteGetAllStates).toHaveBeenCalledWith();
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
});
