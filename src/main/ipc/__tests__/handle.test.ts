import { describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';

const ipc = vi.hoisted(() => ({ handle: vi.fn(), on: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: ipc }));

import { handle, on } from '../handle';
import { instrumentIpcHandlers } from '../instrumentIpc';

const rollup = { totalTokens: 1, totalCostUsd: 2, taskCount: 3 };

describe('handle', () => {
  it('registers on ipcMain.handle so instrumentIpc wraps it', async () => {
    const registered = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    ipc.handle.mockImplementation((channel, listener) => void registered.set(channel, listener));
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);

    handle('tokenStats:getGlobal', () => ({ success: false, error: 'no db', code: 'UNKNOWN' }));

    const answer = await registered.get('tokenStats:getGlobal')!({});
    expect(answer).toEqual({ success: false, error: 'no db', code: 'UNKNOWN' });
    expect(sink.failure).toHaveBeenCalledWith('tokenStats:getGlobal', 'UNKNOWN');
  });

  it('hands the handler the event and the wire arguments', () => {
    const calls: unknown[] = [];
    ipc.handle = vi.fn();
    handle('tokenStats:getProject', (_event, projectId) => {
      calls.push(projectId);
      return { success: true, data: rollup };
    });
    const listener = ipc.handle.mock.calls[0]![1] as (e: IpcMainInvokeEvent, id: string) => unknown;
    listener({} as IpcMainInvokeEvent, 'p1');
    expect(calls).toEqual(['p1']);
  });

  it('rejects a channel, arguments or an answer outside the contract', () => {
    // @ts-expect-error not an invoke channel
    handle('tokenStats:nope', () => ({ success: true, data: rollup }));
    // @ts-expect-error the wire carries a project id, not a number
    handle('tokenStats:getProject', (_event, projectId: number) => {
      void projectId;
      return { success: true, data: rollup };
    });
    // @ts-expect-error answers a rollup, not a string
    handle('tokenStats:getGlobal', () => ({ success: true, data: 'rollup' }));
  });
});

describe('on', () => {
  it('registers on ipcMain.on with the wire arguments', () => {
    const seen: unknown[] = [];
    on('pty:kill', (_event, id) => void seen.push(id));
    const [channel, listener] = ipc.on.mock.calls[0]! as [
      string,
      (e: IpcMainEvent, id: string) => void,
    ];
    expect(channel).toBe('pty:kill');
    listener({} as IpcMainEvent, 't1');
    expect(seen).toEqual(['t1']);
  });

  it('rejects a channel or arguments outside the contract', () => {
    // @ts-expect-error an invoke channel, not a send
    on('tokenStats:getGlobal', () => {});
    // @ts-expect-error pty:kill carries an id string
    on('pty:kill', (_event, id: number) => void id);
  });
});
