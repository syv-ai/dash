import { describe, it, expect, vi, beforeEach } from 'vitest';

type FakeWin = { isDestroyed: () => boolean; webContents: { send: ReturnType<typeof vi.fn> } };
const windows: FakeWin[] = [];

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => windows } }));

import type { BrowserWindow, WebContents } from 'electron';
import { broadcast, sendTo } from '../broadcast';

function fakeWin(opts: { destroyed?: boolean; throws?: boolean } = {}): FakeWin {
  return {
    isDestroyed: () => opts.destroyed ?? false,
    webContents: {
      send: vi.fn(() => {
        if (opts.throws) throw new Error('gone');
      }),
    },
  };
}

describe('broadcast', () => {
  beforeEach(() => {
    windows.length = 0;
  });

  it('sends the channel and its payload to each live window', () => {
    const a = fakeWin();
    const b = fakeWin();
    windows.push(a, b);
    broadcast('git:statusChanged', { id: 'w1' });
    expect(a.webContents.send).toHaveBeenCalledWith('git:statusChanged', { id: 'w1' });
    expect(b.webContents.send).toHaveBeenCalledWith('git:statusChanged', { id: 'w1' });
  });

  it('sends with no payload when given none', () => {
    const a = fakeWin();
    windows.push(a);
    broadcast('devMemory:requestReport');
    expect(a.webContents.send).toHaveBeenCalledWith('devMemory:requestReport');
  });

  it('skips destroyed windows', () => {
    const dead = fakeWin({ destroyed: true });
    const live = fakeWin();
    windows.push(dead, live);
    broadcast('task:changed', { projectId: 'p' });
    expect(dead.webContents.send).not.toHaveBeenCalled();
    expect(live.webContents.send).toHaveBeenCalledOnce();
  });

  it('does not throw when a send fails, and still reaches the other windows', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = fakeWin({ throws: true });
    const good = fakeWin();
    windows.push(bad, good);
    expect(() => broadcast('app:toast', { kind: 'info', title: 'hi' })).not.toThrow();
    expect(good.webContents.send).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('sendTo', () => {
  it('sends to a window through its web contents and reports it sent', () => {
    const win = fakeWin();
    expect(sendTo(win as unknown as BrowserWindow, 'task:changed', { projectId: 'p' })).toBe(true);
    expect(win.webContents.send).toHaveBeenCalledWith('task:changed', { projectId: 'p' });
  });

  it('sends to web contents directly, dynamic channels included', () => {
    const contents = { isDestroyed: () => false, send: vi.fn() };
    expect(sendTo(contents as unknown as WebContents, 'pty:data:t1', 'out')).toBe(true);
    expect(contents.send).toHaveBeenCalledWith('pty:data:t1', 'out');
  });

  it('skips a destroyed target and reports it did not send', () => {
    const win = fakeWin({ destroyed: true });
    expect(sendTo(win as unknown as BrowserWindow, 'devMemory:requestReport')).toBe(false);
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it('reports a failed send instead of throwing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const win = fakeWin({ throws: true });
    expect(sendTo(win as unknown as BrowserWindow, 'devMemory:requestReport')).toBe(false);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('rejects a channel or payload that is not in MainEvents', () => {
    const win = fakeWin() as unknown as BrowserWindow;
    // @ts-expect-error not a channel main sends
    sendTo(win, 'nope:channel');
    // @ts-expect-error task:changed carries a projectId
    sendTo(win, 'task:changed', { taskId: 't' });
    // @ts-expect-error one payload per event
    sendTo(win, 'git:statusChanged', { id: 'w1' }, { extra: 1 });
    // @ts-expect-error devMemory:requestReport has no payload
    sendTo(win, 'devMemory:requestReport', {});
  });
});
