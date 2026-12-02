import { describe, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc';

const m = vi.hoisted(() => ({ prsForCheckout: vi.fn() }));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git', () => ({ GitService: {} }));
vi.mock('@main/services/review', () => ({
  prContextFor: vi.fn(),
  prContextForProject: vi.fn(),
  UnsupportedForgeError: class extends Error {},
  loadPrDetails: vi.fn(),
  prsForCheckout: m.prsForCheckout,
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
  it("passes a failure's code through, so the renderer can tell no connection from no PRs", async () => {
    const { IpcError } = await import('@main/utils/errors');
    m.prsForCheckout.mockRejectedValue(
      new IpcError("The Azure CLI isn't signed in (az login)", 'AZ_SIGNED_OUT'),
    );
    expect(await invoke('pr:forCheckout', { ...where, defaultBranch: 'main' })).toEqual({
      success: false,
      error: "The Azure CLI isn't signed in (az login)",
      code: 'AZ_SIGNED_OUT',
    });
  });
});
