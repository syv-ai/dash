import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  loadLocalConfig: vi.fn(),
  loadSharedWorkspaceConfig: vi.fn(),
  loadWorkspaceConfig: vi.fn(),
  saveLocalConfig: vi.fn(),
  writeWorkspaceConfig: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('@main/db', () => ({
  databaseService: {
    getProjectAt: (path: string) => (path === '/p' ? { id: 'p1', path } : undefined),
  },
}));
const capture = vi.hoisted(() => vi.fn());
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture } }));
vi.mock('@main/services/projects', () => m);

import { ipcMain } from 'electron';
import { registerWorkspaceConfigIpc } from '../workspaceConfigIpc';

const invoke = (channel: string, ...raw: unknown[]): Promise<unknown> => {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...raw));
};

const notFound = { success: false, code: 'NOT_FOUND' };

beforeAll(() => registerWorkspaceConfigIpc());
beforeEach(() => {
  capture.mockClear();
  for (const fn of Object.values(m)) fn.mockReset();
  m.saveLocalConfig.mockResolvedValue(undefined);
});

describe("workspace config answers only for one of Dash's projects", () => {
  it('writes .dash/ into a project', async () => {
    expect(await invoke('workspaceConfig:write', { projectPath: '/p', config: {} })).toEqual({
      success: true,
    });
    expect(m.writeWorkspaceConfig).toHaveBeenCalledWith('/p', {});
    expect(await invoke('workspaceConfig:writeLocal', { projectPath: '/p', config: {} })).toEqual({
      success: true,
    });
    expect(m.saveLocalConfig).toHaveBeenCalledWith('/p', {});
  });

  it('takes a personal value into the personal file only', async () => {
    const session = { appendSystemPrompt: 'Use pnpm.', autoCompactWindow: 600_000 };
    await invoke('workspaceConfig:write', { projectPath: '/p', config: { session } });
    expect(m.writeWorkspaceConfig).toHaveBeenCalledWith('/p', {
      session: { appendSystemPrompt: 'Use pnpm.' },
    });
    const own = { session: { autoCompactWindow: 600_000 } };
    await invoke('workspaceConfig:writeLocal', { projectPath: '/p', config: own });
    expect(m.saveLocalConfig).toHaveBeenCalledWith('/p', own);
  });

  it('counts an auto-compact window the person sets or clears, in a bucket', async () => {
    const write = (config: unknown) =>
      invoke('workspaceConfig:writeLocal', { projectPath: '/p', config });
    await write({ sidebarTabs: { prs: 'hide' } });
    await write({ session: { autoCompactWindow: 600_000 } });
    await write({ session: { autoCompactWindow: undefined } });
    m.saveLocalConfig.mockRejectedValueOnce(new Error('EACCES'));
    await write({ session: { autoCompactWindow: 150_000 } });
    expect(capture.mock.calls).toEqual([
      ['auto_compact_window_set', { window_bucket: 'gt_200k' }],
      ['auto_compact_window_set', { window_bucket: 'cleared' }],
    ]);
  });

  it('writes nothing into any other folder', async () => {
    expect(
      await invoke('workspaceConfig:write', { projectPath: '/elsewhere', config: {} }),
    ).toMatchObject(notFound);
    expect(
      await invoke('workspaceConfig:writeLocal', { projectPath: '/elsewhere', config: {} }),
    ).toMatchObject(notFound);
    expect(m.writeWorkspaceConfig).not.toHaveBeenCalled();
    expect(m.saveLocalConfig).not.toHaveBeenCalled();
  });

  it('reads nothing from any other folder', async () => {
    expect(await invoke('workspaceConfig:read', '/elsewhere')).toMatchObject(notFound);
    expect(await invoke('workspaceConfig:readLocal', '/elsewhere')).toMatchObject(notFound);
    expect(m.loadWorkspaceConfig).not.toHaveBeenCalled();
    expect(m.loadLocalConfig).not.toHaveBeenCalled();
  });
});
