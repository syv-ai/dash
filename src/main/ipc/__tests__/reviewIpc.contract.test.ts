import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc';

const m = vi.hoisted(() => ({
  reply: vi.fn(),
  replyGeneral: vi.fn(),
  prsForCheckout: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git', () => ({ checkoutVsHead: vi.fn(), GitService: {} }));
vi.mock('@main/services/review', () => ({
  prContextFor: () => ({ provider: 'github', adapter: { replyGeneral: m.replyGeneral }, ctx: {} }),
  prContextForProject: vi.fn(),
  UnsupportedForgeError: class extends Error {},
  appPrContextDeps: {},
  appSetReviewMode: vi.fn(),
  appTaskPrs: vi.fn(),
  loadPrDetails: vi.fn(),
  loadPrReview: vi.fn(),
  taskReviews: () => ({ reply: m.reply }),
  SummaryConflictError: class extends Error {},
  prsForCheckout: m.prsForCheckout,
  writeCiReport: vi.fn(),
  viewedFilesRepo: vi.fn(),
}));

import { ipcMain } from 'electron';
import { registerReviewIpc } from '../reviewIpc';

registerReviewIpc();
const handlers = new Map(
  vi.mocked(ipcMain.handle).mock.calls.map(([ch, fn]) => [ch, fn as (...a: unknown[]) => unknown]),
);
const invoke = (channel: InvokeChannel, ...args: unknown[]) => handlers.get(channel)!({}, ...args);

const where = { projectId: 'p1', cwd: '/r' };
// A leading indent makes a Markdown code block: the text goes out as written.
const body = '    const x = 1;\n';

beforeEach(() => vi.clearAllMocks());

describe('the reply channels post what the person wrote', () => {
  it('prReview:reply posts the body untrimmed and refuses a blank one', async () => {
    m.reply.mockResolvedValue({ id: 'c1' });
    const args = { ...where, taskId: 't1', number: 4, threadId: 'th1' };
    expect(await invoke('prReview:reply', { ...args, body })).toEqual({
      success: true,
      data: { id: 'c1' },
    });
    expect(m.reply.mock.calls[0]![3]).toMatchObject({ body });
    expect(await invoke('prReview:reply', { ...args, body: ' \n ' })).toMatchObject({
      success: false,
      code: 'VALIDATION',
    });
    expect(m.reply).toHaveBeenCalledOnce();
  });

  it('prReview:replyGeneral posts the body untrimmed and refuses a blank one', async () => {
    m.replyGeneral.mockResolvedValue({ id: 'c2' });
    const to = { id: 'g1', author: 'a', body: 'b' };
    await invoke('prReview:replyGeneral', { ...where, number: 4, to, body });
    expect(m.replyGeneral).toHaveBeenCalledWith({}, 4, to, body);
    expect(
      await invoke('prReview:replyGeneral', { ...where, number: 4, to, body: '' }),
    ).toMatchObject({ code: 'VALIDATION' });
  });
});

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
