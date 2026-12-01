import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  loadLocalTaskDefaults: vi.fn(),
  loadSharedWorkspaceConfig: vi.fn(),
  loadWorkspaceConfig: vi.fn(),
  writeLocalTaskDefaults: vi.fn(),
  writeWorkspaceConfig: vi.fn(),
  ensureExcluded: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('@main/db', () => ({ DatabaseService: { getProjects: () => [{ id: 'p1', path: '/p' }] } }));
vi.mock('@main/services/projects', () => m);
vi.mock('@main/services/git', () => ({
  GitService: { ensureExcluded: m.ensureExcluded },
  LOCAL_CONFIG_EXCLUDE_ENTRY: '.dash/config.local.json',
}));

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
  for (const fn of Object.values(m)) fn.mockReset();
  m.ensureExcluded.mockResolvedValue(undefined);
});

describe("workspace config answers only for one of Dash's projects", () => {
  it('writes .dash/ into a project', async () => {
    expect(await invoke('workspaceConfig:write', { projectPath: '/p', config: {} })).toEqual({
      success: true,
    });
    expect(m.writeWorkspaceConfig).toHaveBeenCalledWith('/p', {});
    expect(await invoke('workspaceConfig:writeLocal', { projectPath: '/p', defaults: {} })).toEqual(
      { success: true },
    );
    expect(m.writeLocalTaskDefaults).toHaveBeenCalledWith('/p', {});
    expect(m.ensureExcluded).toHaveBeenCalledWith('/p', '.dash/config.local.json');
  });

  it('writes nothing into any other folder', async () => {
    expect(
      await invoke('workspaceConfig:write', { projectPath: '/elsewhere', config: {} }),
    ).toMatchObject(notFound);
    expect(
      await invoke('workspaceConfig:writeLocal', { projectPath: '/elsewhere', defaults: {} }),
    ).toMatchObject(notFound);
    expect(m.writeWorkspaceConfig).not.toHaveBeenCalled();
    expect(m.writeLocalTaskDefaults).not.toHaveBeenCalled();
    expect(m.ensureExcluded).not.toHaveBeenCalled();
  });

  it('reads nothing from any other folder', async () => {
    expect(await invoke('workspaceConfig:read', '/elsewhere')).toMatchObject(notFound);
    expect(await invoke('workspaceConfig:readLocal', '/elsewhere')).toMatchObject(notFound);
    expect(m.loadWorkspaceConfig).not.toHaveBeenCalled();
    expect(m.loadLocalTaskDefaults).not.toHaveBeenCalled();
  });
});
