import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  getProjectAt: vi.fn(),
  probe: { installed: true, version: '2.2.0', path: '/bin/claude' },
  claude: {
    detectClaudeCli: vi.fn(),
    redetectClaudeCli: vi.fn(),
    describeUnsupportedClaude: vi.fn(),
    MIN_CLAUDE_VERSION: '2.1.0',
    appHome: () => 'home of the app',
    homeOfProject: (id: string) => `home of ${id}`,
    readCommitAttribution: vi.fn(),
    readBypassAvailability: vi.fn(),
    listSlashCommands: vi.fn(),
    listAgents: vi.fn(),
  },
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/db', () => ({
  databaseService: {
    getProjectAt: m.getProjectAt,
    getTask: (id: string) => (id === 't' ? { id, path: '/wt/t' } : undefined),
  },
}));
vi.mock('@main/services/claude', () => m.claude);
vi.mock('@main/services/session', () => ({
  startHomeOf: (task: { id: string }) => `home of task ${task.id}`,
}));

import { ipcMain } from 'electron';
import { registerClaudeIpc } from '../claudeIpc';

const VALIDATION = { success: false, code: 'VALIDATION' };
const NOT_FOUND = { success: false, code: 'NOT_FOUND' };
const row = { id: 'x' };

// Captured once at registration: beforeEach's clearAllMocks would wipe the mock calls.
let handleCalls: Parameters<typeof ipcMain.handle>[] = [];

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const call = handleCalls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...args));
}

beforeAll(() => {
  registerClaudeIpc();
  handleCalls = [...vi.mocked(ipcMain.handle).mock.calls];
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('claude IPC', () => {
  it('claude:detect rejects a malformed argument', async () => {
    for (const malformed of ['refresh', { refresh: 'yes' }]) {
      expect(await invoke('claude:detect', malformed)).toMatchObject(VALIDATION);
    }
    expect(m.claude.detectClaudeCli).not.toHaveBeenCalled();
    expect(m.claude.redetectClaudeCli).not.toHaveBeenCalled();
  });

  it('claude:detect re-runs the probe when told to refresh', async () => {
    m.claude.describeUnsupportedClaude.mockReturnValue(null);
    m.claude.redetectClaudeCli.mockResolvedValue(m.probe);
    expect(await invoke('claude:detect', { refresh: true })).toEqual({
      success: true,
      data: { ...m.probe, minVersion: '2.1.0', supported: true, unsupportedReason: null },
    });
    expect(m.claude.redetectClaudeCli).toHaveBeenCalled();
    expect(m.claude.detectClaudeCli).not.toHaveBeenCalled();
    expect(m.claude.describeUnsupportedClaude).toHaveBeenCalledWith(m.probe);
  });

  it('claude:getAttribution rejects a malformed argument', async () => {
    expect(await invoke('claude:getAttribution', 42)).toMatchObject(VALIDATION);
    expect(m.claude.readCommitAttribution).not.toHaveBeenCalled();
  });

  it("claude:getAttribution reads the project's home, or without one the app's", async () => {
    m.getProjectAt.mockReturnValue({ id: 'a', path: '/repos/a' });
    m.claude.readCommitAttribution.mockResolvedValue('Made by me');
    expect(await invoke('claude:getAttribution', '/repos/a')).toEqual({
      success: true,
      data: 'Made by me',
    });
    expect(m.claude.readCommitAttribution).toHaveBeenLastCalledWith('home of a', '/repos/a');
    await invoke('claude:getAttribution');
    expect(m.claude.readCommitAttribution).toHaveBeenLastCalledWith('home of the app', undefined);
  });

  it('claude:bypassAvailability rejects a malformed argument', async () => {
    for (const malformed of ['', {}, { projectPath: '' }]) {
      expect(await invoke('claude:bypassAvailability', malformed)).toMatchObject(VALIDATION);
    }
    expect(m.claude.readBypassAvailability).not.toHaveBeenCalled();
  });

  it("claude:bypassAvailability reads the task's own home, or the project's for a new one", async () => {
    const availability = { available: true };
    m.claude.readBypassAvailability.mockResolvedValue(availability);
    m.getProjectAt.mockReturnValue({ id: 'a', path: '/repos/a' });
    expect(await invoke('claude:bypassAvailability', { taskId: 't' })).toEqual({
      success: true,
      data: availability,
    });
    await invoke('claude:bypassAvailability', { projectPath: '/repos/a' });
    expect(m.claude.readBypassAvailability.mock.calls).toEqual([
      ['home of task t', '/wt/t'],
      ['home of a', '/repos/a'],
    ]);
    expect(await invoke('claude:bypassAvailability', { taskId: 'gone' })).toMatchObject(NOT_FOUND);
  });

  it('claude:listSlashCommands and claude:listAgents answer only for a Dash project', async () => {
    m.getProjectAt.mockImplementation((path: string) =>
      path === '/p' ? { id: 'p', path } : undefined,
    );
    m.claude.listSlashCommands.mockResolvedValue([row]);
    m.claude.listAgents.mockResolvedValue([row]);
    expect(await invoke('claude:listSlashCommands', { projectPath: '/p' })).toEqual({
      success: true,
      data: [row],
    });
    expect(
      await invoke('claude:listAgents', { projectPath: '/p', extraArgs: '--plugin-dir /x' }),
    ).toEqual({ success: true, data: [row] });
    expect(m.claude.listAgents).toHaveBeenCalledWith('home of p', '/p', ['/x']);
    expect(await invoke('claude:listSlashCommands', { projectPath: '/other' })).toMatchObject(
      NOT_FOUND,
    );
    expect(await invoke('claude:listAgents', { projectPath: '/other' })).toMatchObject(NOT_FOUND);
  });
});
