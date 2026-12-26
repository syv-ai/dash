import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const svc = vi.hoisted(() => ({
  activity: vi.fn(),
  statusLine: vi.fn(),
  usageLimit: vi.fn(),
  rateLimits: vi.fn(),
  sessions: vi.fn(),
  autoUpdate: vi.fn(),
  claudeUpdate: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/session', () => ({
  activityMonitor: { getAll: svc.activity },
  supervisorService: { getSessions: svc.sessions },
}));
vi.mock('@main/services/claude', () => ({
  contextUsageService: { getAllStatusLine: svc.statusLine },
}));
vi.mock('@main/services/usage', () => ({
  usageLimitService: { get: svc.usageLimit },
  limitReadingsService: { get: svc.rateLimits },
}));
vi.mock('@main/services/appUpdate', () => ({ autoUpdateService: { getStatus: svc.autoUpdate } }));
vi.mock('@main/services/claude/update', () => ({
  claudeUpdateService: { getState: svc.claudeUpdate },
}));

import { ipcMain } from 'electron';
import { registerEventsIpc } from '../eventsIpc';
import { instrumentIpcHandlers } from '../instrumentIpc';

/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);

const invoke = (channel: string, ...raw: unknown[]): Promise<unknown> => {
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...raw));
};

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };
const sink = { failure: vi.fn(), exception: vi.fn() };

beforeAll(() => {
  // As main does (ipc/index.ts): the handlers report their failures by their report key.
  instrumentIpcHandlers(ipcMain, sink);
  registerEventsIpc();
});

beforeEach(() => {
  for (const fn of [...Object.values(svc), ...Object.values(sink)]) fn.mockReset();
});

describe('events:snapshot', () => {
  const cases = [
    ['pty:activity', svc.activity, { t1: { state: 'busy' } }],
    ['pty:statusLine', svc.statusLine, { t1: { model: 'Opus' } }],
    ['usage:limit', svc.usageLimit, { default: { limit: 'sevenDay', resetsAt: 9, hitAt: 1 } }],
    [
      'usage:rateLimits',
      svc.rateLimits,
      { default: { limits: { sevenDay: null }, heardAt: 1, login: 0 } },
    ],
    ['session:list', svc.sessions, [{ id: 'abcd1234', cwd: '/p/a' }]],
    ['autoUpdate:status', svc.autoUpdate, { state: 'ready', availableVersion: '0.27.0' }],
    ['claudeUpdate:state', svc.claudeUpdate, { outdated: [] }],
  ] as const;

  for (const [channel, getter, held] of cases) {
    it(`${channel} answers what its service holds now`, async () => {
      getter.mockReturnValue(held);
      expect(await invoke('events:snapshot', channel)).toEqual({ success: true, data: held });
      expect(getter).toHaveBeenCalledOnce();
    });
  }

  it('an event that carries a delta, not whole state, is refused', async () => {
    expect(await invoke('events:snapshot', 'pty:remoteControlChanged')).toEqual(validation);
    expect(await invoke('events:snapshot')).toEqual(validation);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });

  it('reports a throwing getter as events:snapshot#<channel>', async () => {
    svc.statusLine.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await invoke('events:snapshot', 'pty:statusLine')).toMatchObject({ success: false });
    expect(sink.exception).toHaveBeenCalledWith(
      expect.any(Error),
      'events:snapshot#pty:statusLine',
    );
  });
});
