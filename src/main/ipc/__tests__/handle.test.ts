import { describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';

const ipc = vi.hoisted(() => ({ handle: vi.fn(), on: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: ipc }));

import { z } from 'zod';
import { handle, on } from '../handle';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { createReportKey } from '../reportKey';
import { IpcError } from '@main/utils/errors';
import type { IpcResponse, TokenStatsRollup } from '@shared/types';

const rollup = { totalTokens: 1, totalCostUsd: 2, taskCount: 3 };
type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;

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

  it('hands the handler the event and the parsed arguments', async () => {
    const calls: unknown[] = [];
    ipc.handle = vi.fn();
    handle('tokenStats:getProject', [z.string().trim()], (_event, projectId) => {
      calls.push(projectId);
      return { success: true, data: rollup };
    });
    const listener = ipc.handle.mock.calls[0]![1] as Listener;
    expect(await listener({} as IpcMainInvokeEvent, ' p1 ')).toEqual({
      success: true,
      data: rollup,
    });
    expect(calls).toEqual(['p1']);
  });

  it('answers a bad argument with VALIDATION and never runs the handler', async () => {
    const fn = vi.fn((): IpcResponse<TokenStatsRollup> => ({ success: true, data: rollup }));
    ipc.handle = vi.fn();
    handle('tokenStats:getProject', [z.string()], fn);
    const listener = ipc.handle.mock.calls[0]![1] as Listener;
    expect(await listener({} as IpcMainInvokeEvent, 42)).toEqual({
      success: false,
      code: 'VALIDATION',
      error: expect.stringContaining('tokenStats:getProject'),
    });
    expect(await listener({} as IpcMainInvokeEvent)).toMatchObject({ code: 'VALIDATION' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('answers a throw instead of rejecting, and reports it to the exception sink', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    const boom = new Error('boom');
    handle('tokenStats:getProject', [z.string()], () => {
      throw boom;
    });
    expect(await registered.get('tokenStats:getProject')!({} as IpcMainInvokeEvent, 'p1')).toEqual({
      success: false,
      error: 'boom',
      code: 'UNKNOWN',
    });
    expect(sink.exception).toHaveBeenCalledWith(boom, 'tokenStats:getProject');
  });

  it('answers and reports a throw from a channel with no arguments the same way', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    const boom = new Error('no db');
    handle('tokenStats:getGlobal', () => {
      throw boom;
    });
    expect(await registered.get('tokenStats:getGlobal')!({} as IpcMainInvokeEvent)).toEqual({
      success: false,
      error: 'no db',
      code: 'UNKNOWN',
    });
    expect(sink.exception).toHaveBeenCalledWith(boom, 'tokenStats:getGlobal');
    expect(sink.failure).toHaveBeenCalledWith('tokenStats:getGlobal', 'UNKNOWN');
  });

  it("answers an IpcError's code and data, as a channel's coded failure", async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    handle('diffComments:upsert', [z.any()], () => {
      throw new IpcError('changed', 'CONFLICT', { data: { id: 'c1' } });
    });
    expect(await registered.get('diffComments:upsert')!({} as IpcMainInvokeEvent, {})).toEqual({
      success: false,
      error: 'changed',
      code: 'CONFLICT',
      data: { id: 'c1' },
    });
    expect(sink.exception).not.toHaveBeenCalled();
    expect(sink.failure).toHaveBeenCalledWith('diffComments:upsert', 'CONFLICT');
  });

  it('reports a throw from a keyed channel to the exception sink by channel#op', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    // The test narrows the channel's arguments to the one id it sends, so that id can be an op.
    const keyed = createReportKey<{ 'tokenStats:getProject': [projectId: 'p1'] }>({
      'tokenStats:getProject': { op: (projectId) => projectId, ops: ['p1'] },
    });
    instrumentIpcHandlers(ipc, sink, keyed);
    const boom = new Error('boom');
    handle('tokenStats:getProject', [z.string()], () => {
      throw boom;
    });
    await registered.get('tokenStats:getProject')!({} as IpcMainInvokeEvent, 'p1');
    expect(sink.exception).toHaveBeenCalledWith(boom, 'tokenStats:getProject#p1');
  });

  it('answers an IpcError as a plain failure, not an exception', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    handle('tokenStats:getProject', [z.string()], () => {
      throw new IpcError('no such project', 'NOT_FOUND');
    });
    const listener = registered.get('tokenStats:getProject')!;
    expect(await listener({} as IpcMainInvokeEvent, 'p1')).toMatchObject({ code: 'NOT_FOUND' });
    expect(await listener({} as IpcMainInvokeEvent, 1)).toMatchObject({ code: 'VALIDATION' });
    expect(sink.exception).not.toHaveBeenCalled();
    expect(sink.failure.mock.calls).toEqual([
      ['tokenStats:getProject', 'NOT_FOUND'],
      ['tokenStats:getProject', 'VALIDATION'],
    ]);
  });

  it('rejects a channel, arguments or an answer outside the contract', () => {
    // @ts-expect-error not an invoke channel
    handle('tokenStats:nope', () => ({ success: true, data: rollup }));
    // @ts-expect-error the argument is a project id, not a number
    handle('tokenStats:getProject', [z.number()], () => ({ success: true, data: rollup }));
    // @ts-expect-error one schema per argument: too many
    handle('tokenStats:getProject', [z.string(), z.string()], () => ({
      success: true,
      data: rollup,
    }));
    // @ts-expect-error a channel with an argument names its schema
    handle('tokenStats:getProject', () => ({ success: true, data: rollup }));
    // @ts-expect-error answers a rollup, not a string
    handle('tokenStats:getGlobal', () => ({ success: true, data: 'rollup' }));
  });
});

describe('on', () => {
  it('registers on ipcMain.on and hands the listener the parsed arguments', () => {
    const seen: unknown[] = [];
    on('app:clipboardWriteText', [z.string().trim()], (_event, text) => void seen.push(text));
    const [channel, listener] = ipc.on.mock.calls[0]! as [
      string,
      (e: IpcMainEvent, ...args: unknown[]) => void,
    ];
    expect(channel).toBe('app:clipboardWriteText');
    listener({} as IpcMainEvent, ' t1 ');
    expect(seen).toEqual(['t1']);
  });

  it('drops and logs a bad argument without calling the listener', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn = vi.fn();
    ipc.on.mockClear();
    on('app:clipboardWriteText', [z.string()], fn);
    const listener = ipc.on.mock.calls[0]![1] as (e: IpcMainEvent, ...args: unknown[]) => void;
    listener({} as IpcMainEvent, 123);
    expect(fn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('dropping app:clipboardWriteText'));
    error.mockRestore();
  });

  it('rejects a channel or arguments outside the contract', () => {
    // @ts-expect-error an invoke channel, not a send
    on('tokenStats:getGlobal', [], () => {});
    // @ts-expect-error app:clipboardWriteText carries a string
    on('app:clipboardWriteText', [z.number()], () => {});
  });
});
