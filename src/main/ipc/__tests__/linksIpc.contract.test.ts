import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type { LinkOutcome } from '@shared/links';
import { IpcError } from '@main/utils/errors';

const m = vi.hoisted(() => ({ open: vi.fn(), confirm: vi.fn() }));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

import { ipcMain } from 'electron';
import { registerLinksIpc } from '../linksIpc';

const invoke = (channel: string, raw: unknown): Promise<unknown> => {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, raw));
};

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };
const opened: LinkOutcome = { status: 'opened' };

beforeAll(() => registerLinksIpc({ open: m.open, confirm: m.confirm }));

beforeEach(() => {
  m.open.mockReset().mockResolvedValue(opened);
  m.confirm.mockReset().mockResolvedValue(opened);
});

describe('links:open', () => {
  it.each([
    ['no argument', undefined],
    ['a bare string', 'https://example.com'],
    ['a url that is not a string', { url: 42 }],
    ['a taskId that is not a string', { url: 'https://example.com', taskId: 7 }],
    ['a text that is not a string', { url: 'https://example.com', text: 7 }],
    ['a text longer than a link and one', { url: 'https://example.com', text: 'x'.repeat(8194) }],
  ])('rejects %s and opens nothing', async (_name, raw) => {
    expect(await invoke('links:open', raw)).toEqual(validation);
    expect(m.open).not.toHaveBeenCalled();
  });

  it('answers what the opener did', async () => {
    const confirm: LinkOutcome = {
      status: 'confirm',
      ticket: 't',
      ask: { kind: 'app', scheme: 'slack', appName: 'Slack', url: 'slack://x' },
    };
    m.open.mockResolvedValue(confirm);
    expect(await invoke('links:open', { url: 'slack://x' })).toEqual({
      success: true,
      data: confirm,
    });
    expect(m.open).toHaveBeenCalledExactlyOnceWith({ url: 'slack://x' });
  });

  it('passes the text the link showed on, up to one past the length of a link', async () => {
    await invoke('links:open', { url: 'https://example.com', text: 'x'.repeat(8193) });
    expect(m.open).toHaveBeenCalledExactlyOnceWith({
      url: 'https://example.com',
      text: 'x'.repeat(8193),
    });
  });

  it('passes the task on as an id only, never a root the renderer names', async () => {
    await invoke('links:open', { url: 'file:///etc/hosts', taskId: 't1', root: '/etc' });
    expect(m.open).toHaveBeenCalledExactlyOnceWith({ url: 'file:///etc/hosts', taskId: 't1' });
  });

  it('answers a failed open with its code instead of throwing', async () => {
    m.open.mockRejectedValue(new IpcError('no app for the file', 'UNAVAILABLE'));
    expect(await invoke('links:open', { url: 'https://example.com' })).toEqual({
      success: false,
      error: 'no app for the file',
      code: 'UNAVAILABLE',
    });
  });
});

describe('links:confirm', () => {
  it.each([
    ['no argument', undefined],
    ['a bare ticket', 't'],
    ['a ticket that is not a string', { ticket: 1 }],
  ])('rejects %s and runs nothing', async (_name, raw) => {
    expect(await invoke('links:confirm', raw)).toEqual(validation);
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it('redeems the ticket and answers what the opener did', async () => {
    expect(await invoke('links:confirm', { ticket: 't' })).toEqual({
      success: true,
      data: opened,
    });
    expect(m.confirm).toHaveBeenCalledExactlyOnceWith({ ticket: 't' });
  });

  it('answers a failed open with its code instead of throwing', async () => {
    m.confirm.mockRejectedValue(new IpcError('no app for the file', 'UNAVAILABLE'));
    expect(await invoke('links:confirm', { ticket: 't' })).toEqual({
      success: false,
      error: 'no app for the file',
      code: 'UNAVAILABLE',
    });
  });
});
