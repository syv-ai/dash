import { describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';

const ipc = vi.hoisted(() => ({ handle: vi.fn(), on: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: ipc }));

import { z } from 'zod';
import { handle, on } from '../handle';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { createReportKey } from '../reportKey';
import { IpcError } from '@main/utils/errors';
import type { IpcResponse } from '@shared/ipcResponse';

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;

describe('handle', () => {
  it('registers on ipcMain.handle so instrumentIpc wraps it', async () => {
    const registered = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    ipc.handle.mockImplementation((channel, listener) => void registered.set(channel, listener));
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);

    handle('pty:getRemoteControlStates', () => ({
      success: false,
      error: 'no db',
      code: 'UNKNOWN',
    }));

    const answer = await registered.get('pty:getRemoteControlStates')!({});
    expect(answer).toEqual({ success: false, error: 'no db', code: 'UNKNOWN' });
    expect(sink.failure).toHaveBeenCalledWith('pty:getRemoteControlStates', 'UNKNOWN');
  });

  it('hands the handler the event and the parsed arguments', async () => {
    const calls: unknown[] = [];
    ipc.handle = vi.fn();
    handle('git:currentBranch', [z.string().trim()], (_event, taskId) => {
      calls.push(taskId);
      return { success: true, data: 'main' };
    });
    const listener = ipc.handle.mock.calls[0]![1] as Listener;
    expect(await listener({} as IpcMainInvokeEvent, ' t1 ')).toEqual({
      success: true,
      data: 'main',
    });
    expect(calls).toEqual(['t1']);
  });

  it('answers a bad argument with VALIDATION and never runs the handler', async () => {
    const fn = vi.fn((): IpcResponse<string | null> => ({ success: true, data: 'main' }));
    ipc.handle = vi.fn();
    handle('git:currentBranch', [z.string()], fn);
    const listener = ipc.handle.mock.calls[0]![1] as Listener;
    expect(await listener({} as IpcMainInvokeEvent, 42)).toEqual({
      success: false,
      code: 'VALIDATION',
      error: expect.stringContaining('git:currentBranch'),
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
    handle('git:currentBranch', [z.string()], () => {
      throw boom;
    });
    expect(await registered.get('git:currentBranch')!({} as IpcMainInvokeEvent, 't1')).toEqual({
      success: false,
      error: 'boom',
      code: 'UNKNOWN',
    });
    expect(sink.exception).toHaveBeenCalledWith(boom, 'git:currentBranch');
  });

  it('answers and reports a throw from a channel with no arguments the same way', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    const boom = new Error('no db');
    handle('pty:getRemoteControlStates', () => {
      throw boom;
    });
    expect(await registered.get('pty:getRemoteControlStates')!({} as IpcMainInvokeEvent)).toEqual({
      success: false,
      error: 'no db',
      code: 'UNKNOWN',
    });
    expect(sink.exception).toHaveBeenCalledWith(boom, 'pty:getRemoteControlStates');
    expect(sink.failure).toHaveBeenCalledWith('pty:getRemoteControlStates', 'UNKNOWN');
  });

  it("answers an IpcError's code and data, as a channel's coded failure", async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    handle('prReview:setSummary', [z.any()], () => {
      throw new IpcError('changed', 'CONFLICT', { data: { id: 'c1' } });
    });
    expect(await registered.get('prReview:setSummary')!({} as IpcMainInvokeEvent, {})).toEqual({
      success: false,
      error: 'changed',
      code: 'CONFLICT',
      data: { id: 'c1' },
    });
    expect(sink.exception).not.toHaveBeenCalled();
    expect(sink.failure).toHaveBeenCalledWith('prReview:setSummary', 'CONFLICT');
  });

  it('reports a throw from a keyed channel to the exception sink by channel#op', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    // The test narrows the channel's arguments to the one id it sends, so that id can be an op.
    const keyed = createReportKey<{ 'git:currentBranch': [id: 't1'] }>({
      'git:currentBranch': { op: (id) => id, ops: ['t1'] },
    });
    instrumentIpcHandlers(ipc, sink, keyed);
    const boom = new Error('boom');
    handle('git:currentBranch', [z.string()], () => {
      throw boom;
    });
    await registered.get('git:currentBranch')!({} as IpcMainInvokeEvent, 't1');
    expect(sink.exception).toHaveBeenCalledWith(boom, 'git:currentBranch#t1');
  });

  it('answers an IpcError as a plain failure, not an exception', async () => {
    const registered = new Map<string, Listener>();
    ipc.handle = vi.fn(
      (channel: string, listener: Listener) => void registered.set(channel, listener),
    );
    const sink = { failure: vi.fn(), exception: vi.fn() };
    instrumentIpcHandlers(ipc, sink);
    handle('git:currentBranch', [z.string()], () => {
      throw new IpcError('no such task', 'NOT_FOUND');
    });
    const listener = registered.get('git:currentBranch')!;
    expect(await listener({} as IpcMainInvokeEvent, 't1')).toMatchObject({ code: 'NOT_FOUND' });
    expect(await listener({} as IpcMainInvokeEvent, 1)).toMatchObject({ code: 'VALIDATION' });
    expect(sink.exception).not.toHaveBeenCalled();
    expect(sink.failure.mock.calls).toEqual([
      ['git:currentBranch', 'NOT_FOUND'],
      ['git:currentBranch', 'VALIDATION'],
    ]);
  });

  it('rejects a channel, arguments or an answer outside the contract', () => {
    // @ts-expect-error not an invoke channel
    handle('app:nope', () => ({ success: true, data: '1.0.0' }));
    // @ts-expect-error the argument is a folder, not a number
    handle('git:currentBranch', [z.number()], () => ({ success: true, data: 'main' }));
    // @ts-expect-error one schema per argument: too many
    handle('git:currentBranch', [z.string(), z.string()], () => ({ success: true, data: 'main' }));
    // @ts-expect-error a channel with an argument names its schema
    handle('git:currentBranch', () => ({ success: true, data: 'main' }));
    // @ts-expect-error answers a record of states, not a string
    handle('pty:getRemoteControlStates', () => ({ success: true, data: 'main' }));
  });
});

describe('on', () => {
  it('registers on ipcMain.on and hands the listener the parsed arguments', () => {
    const seen: unknown[] = [];
    on(
      'pty:input',
      [z.object({ id: z.string().trim(), data: z.string() })],
      (_event, input) => void seen.push(input.id),
    );
    const [channel, listener] = ipc.on.mock.calls[0]! as [
      string,
      (e: IpcMainEvent, ...args: unknown[]) => void,
    ];
    expect(channel).toBe('pty:input');
    listener({} as IpcMainEvent, { id: ' t1 ', data: 'x' });
    expect(seen).toEqual(['t1']);
  });

  it('drops and logs a bad argument without calling the listener', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn = vi.fn();
    ipc.on.mockClear();
    on('pty:input', [z.object({ id: z.string(), data: z.string() })], fn);
    const listener = ipc.on.mock.calls[0]![1] as (e: IpcMainEvent, ...args: unknown[]) => void;
    listener({} as IpcMainEvent, 123);
    expect(fn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('dropping pty:input'));
    error.mockRestore();
  });

  it('rejects a channel or arguments outside the contract', () => {
    // @ts-expect-error an invoke channel, not a send
    on('pty:getRemoteControlStates', [], () => {});
    // @ts-expect-error pty:input carries an object
    on('pty:input', [z.number()], () => {});
  });
});
