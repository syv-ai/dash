import { describe, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc/contracts';

const m = vi.hoisted(() => ({
  prsForTask: vi.fn(),
  appLinkedPrs: vi.fn(() => [{ provider: 'github', number: 12 }]),
  appUnlinkPr: vi.fn(),
}));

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
  prsForTask: m.prsForTask,
  appLinkedPrs: m.appLinkedPrs,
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

const where = { projectId: 'p1', cwd: '/r' };

describe('pr:forCheckout', () => {
  it("finds none on the project's default branch, as main resolves it", async () => {
    m.prsForTask.mockResolvedValue([]);
    await invoke('pr:forCheckout', where);
    expect(m.prsForTask).toHaveBeenCalledWith('/r', 'main', [], expect.any(Function));
  });

  it("adds the task's linked PRs when it names the task", async () => {
    m.prsForTask.mockResolvedValue([]);
    await invoke('pr:forCheckout', { ...where, taskId: 't1' });
    expect(m.appLinkedPrs).toHaveBeenCalledWith('t1');
    expect(m.prsForTask).toHaveBeenCalledWith(
      '/r',
      'main',
      [{ provider: 'github', number: 12 }],
      expect.any(Function),
    );
  });

  it("passes a failure's code through, so the renderer can tell no connection from no PRs", async () => {
    const { IpcError } = await import('@main/utils/errors');
    m.prsForTask.mockRejectedValue(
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
