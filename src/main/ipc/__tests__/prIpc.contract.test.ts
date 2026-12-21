import { describe, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc/contracts';

const m = vi.hoisted(() => ({ appPrsForTask: vi.fn(), appUnlinkPr: vi.fn() }));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git', () => ({ getCheckedOutBranches: vi.fn() }));
vi.mock('@main/services/projects', () => ({
  declaredDefaultBranch: vi.fn(async () => ({ name: 'main', ref: 'origin/main' })),
}));
vi.mock('../known', () => ({ knownProject: () => ({ id: 'p1', path: '/r' }) }));
vi.mock('@main/services/review', () => ({
  prContextFor: vi.fn(),
  prContextForProject: vi.fn(),
  UnsupportedForgeError: class extends Error {},
  loadPrDetails: vi.fn(),
  appPrsForTask: m.appPrsForTask,
  appUnlinkPr: m.appUnlinkPr,
  writeCiReport: vi.fn(),
}));

import { ipcMain } from 'electron';
import { registerPrIpc } from '../prIpc';

registerPrIpc();
const handlers = new Map(
  vi.mocked(ipcMain.handle).mock.calls.map(([ch, fn]) => [ch, fn as (...a: unknown[]) => unknown]),
);
const invoke = (channel: InvokeChannel, ...args: unknown[]) => handlers.get(channel)!({}, ...args);

const where = { projectId: 'p1', cwd: '/r', taskId: 't1' };

describe('pr:forCheckout', () => {
  it("finds the task's PRs, none from the project's default branch, as main resolves it", async () => {
    m.appPrsForTask.mockResolvedValue({ prs: [], linked: [] });
    expect(await invoke('pr:forCheckout', where)).toEqual({
      success: true,
      data: { prs: [], linked: [] },
    });
    expect(m.appPrsForTask).toHaveBeenCalledWith('t1', 'p1', '/r', 'main');
  });

  it("passes a failure's code through, so the renderer can tell no connection from no PRs", async () => {
    const { IpcError } = await import('@main/utils/errors');
    m.appPrsForTask.mockRejectedValue(
      new IpcError("The Azure CLI isn't signed in (az login)", 'AZ_SIGNED_OUT'),
    );
    expect(await invoke('pr:forCheckout', where)).toEqual({
      success: false,
      error: "The Azure CLI isn't signed in (az login)",
      code: 'AZ_SIGNED_OUT',
    });
  });
});

describe('pr:unlink', () => {
  it('unlinks the PR from the task', async () => {
    await invoke('pr:unlink', { taskId: 't1', provider: 'ado', number: 4 });
    expect(m.appUnlinkPr).toHaveBeenCalledWith('t1', { provider: 'ado', number: 4 });
  });
});
