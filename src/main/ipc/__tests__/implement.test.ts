import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';

const ipc = vi.hoisted(() => ({ handle: vi.fn(), on: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: ipc }));

import { z } from 'zod';
import { invoke, returns, send } from '@shared/ipc/contracts';
import type { IpcFailure } from '@shared/ipcResponse';
import { implement } from '../implement';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { setFaultSink } from '@shared/caught';
import { CommandError, IpcError } from '@main/utils/errors';

const testContract = {
  'test:count': invoke([z.string().trim(), z.number().optional()], returns<number>()),
  'test:clear': invoke([]),
  'test:upsert': invoke(
    [z.object({ id: z.string() })],
    returns<{ id: string }, IpcFailure<'CONFLICT', { id: string }>>(),
  ),
  'test:push': send([z.object({ on: z.boolean() })]),
};

type Answer = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;
type Listener = (event: IpcMainEvent, ...args: unknown[]) => void;

const sink = { failure: vi.fn(), exception: vi.fn() };
const handlers = {
  'test:count': vi.fn((_e: unknown, text: string, times?: number) => text.length * (times ?? 1)),
  'test:clear': vi.fn((): void => undefined),
  'test:upsert': vi.fn((_e: unknown, row: { id: string }) => row),
  'test:push': vi.fn(),
};

const answers = new Map<string, Answer>();
const listeners = new Map<string, Listener>();
const call = (channel: string, ...raw: unknown[]) =>
  answers.get(channel)!({} as IpcMainInvokeEvent, ...raw);

beforeAll(() => {
  ipc.handle.mockImplementation((channel: string, fn: Answer) => void answers.set(channel, fn));
  ipc.on.mockImplementation((channel: string, fn: Listener) => void listeners.set(channel, fn));
  // As main does (ipc/index.ts): every handler reports its failures.
  instrumentIpcHandlers(ipc, sink);
  implement(testContract, handlers);
});

beforeEach(() => {
  for (const fn of [...Object.values(handlers), ...Object.values(sink)]) fn.mockClear();
});

describe('implement', () => {
  it('registers each invoke on ipcMain.handle and each send on ipcMain.on', () => {
    expect([...answers.keys()]).toEqual(['test:count', 'test:clear', 'test:upsert']);
    expect([...listeners.keys()]).toEqual(['test:push']);
  });

  it('throws at registration, registering nothing, when a channel has no handler', () => {
    const contract = { 'test:ready': invoke([]), 'test:orphan': invoke([]) };
    const partial = { 'test:ready': () => undefined } as unknown as Parameters<
      typeof implement<typeof contract>
    >[1];
    expect(() => implement(contract, partial)).toThrow('no handler for test:orphan');
    expect(answers.has('test:ready')).toBe(false);
  });

  it("answers the handler's data, from the parsed arguments", async () => {
    expect(await call('test:count', ' abc ', 2)).toEqual({ success: true, data: 6 });
    expect(await call('test:count', 'ab')).toEqual({ success: true, data: 2 });
  });

  it('answers a success with no data key when the handler returns nothing', async () => {
    expect(await call('test:clear')).toStrictEqual({ success: true });
  });

  it('answers a bad argument with VALIDATION and never runs the handler', async () => {
    expect(await call('test:count', 42)).toEqual({
      success: false,
      code: 'VALIDATION',
      error: expect.stringContaining('test:count'),
    });
    expect(handlers['test:count']).not.toHaveBeenCalled();
    expect(sink.exception).not.toHaveBeenCalled();
  });

  it("answers an IpcError's code and data, without reporting an exception", async () => {
    handlers['test:upsert'].mockImplementationOnce(() => {
      throw new IpcError('changed', 'CONFLICT', { data: { id: 'c1' } });
    });
    expect(await call('test:upsert', { id: 'c1' })).toEqual({
      success: false,
      error: 'changed',
      code: 'CONFLICT',
      data: { id: 'c1' },
    });
    expect(sink.exception).not.toHaveBeenCalled();
    expect(sink.failure).toHaveBeenCalledWith('test:upsert', 'CONFLICT');
  });

  it('answers any other throw as UNKNOWN, logged whole and reported to the exception sink', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('boom');
    handlers['test:clear'].mockImplementationOnce(() => {
      throw boom;
    });
    expect(await call('test:clear')).toEqual({ success: false, error: 'boom', code: 'UNKNOWN' });
    expect(sink.exception).toHaveBeenCalledWith(boom, 'test:clear');
    expect(error).toHaveBeenCalledWith('[fault] [ipc] test:clear failed:', boom);
    error.mockRestore();
  });

  it('answers an IpcError made of a fault with its code, and reports it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refused = new IpcError('not written', 'UNAVAILABLE', { cause: new TypeError('x') });
    handlers['test:clear'].mockImplementationOnce(() => {
      throw refused;
    });
    expect(await call('test:clear')).toEqual({
      success: false,
      error: 'not written',
      code: 'UNAVAILABLE',
    });
    expect(sink.exception).toHaveBeenCalledWith(refused, 'test:clear');
    error.mockRestore();
  });

  it('answers a program that failed as UNKNOWN, counted and logged, with no exception', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = new CommandError('fatal: no such ref');
    handlers['test:clear'].mockImplementationOnce(() => {
      throw failed;
    });
    expect(await call('test:clear')).toMatchObject({ code: 'UNKNOWN' });
    expect(sink.failure).toHaveBeenCalledWith('test:clear', 'UNKNOWN');
    expect(sink.exception).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('[ipc] test:clear failed:', failed);
    error.mockRestore();
  });

  it('hands a send its parsed argument, and drops and reports a bad one', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    listeners.get('test:push')!({} as IpcMainEvent, { on: true, extra: 1 });
    expect(handlers['test:push']).toHaveBeenCalledWith({}, { on: true });
    listeners.get('test:push')!({} as IpcMainEvent, { on: 'yes' });
    expect(handlers['test:push']).toHaveBeenCalledOnce();
    expect(sink.exception.mock.calls).toEqual([[expect.any(IpcError), 'test:push']]);
    error.mockRestore();
  });

  it('reports a send handler that throws or rejects, and keeps listening', async () => {
    const faults = vi.fn();
    setFaultSink(faults);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('boom');
    handlers['test:push'].mockImplementationOnce(() => {
      throw boom;
    });
    handlers['test:push'].mockImplementationOnce(() => Promise.reject(boom));
    listeners.get('test:push')!({} as IpcMainEvent, { on: true });
    listeners.get('test:push')!({} as IpcMainEvent, { on: true });
    await vi.waitFor(() => expect(faults).toHaveBeenCalledTimes(2));
    expect(faults).toHaveBeenCalledWith('ipc.send', boom);
    expect(error).toHaveBeenCalledWith('[fault] [ipc.send] test:push failed', boom);
    setFaultSink(null);
    error.mockRestore();
  });

  // Last: these register again, over the handlers the tests above call.
  it('rejects handlers outside the contract', () => {
    // @ts-expect-error a channel with no handler
    expect(() => implement(testContract, { 'test:count': handlers['test:count'] })).toThrow();
    // @ts-expect-error a handler with no channel
    implement(testContract, { ...handlers, 'test:nope': () => 1 });
    // @ts-expect-error answers a string, not a number
    implement(testContract, { ...handlers, 'test:count': () => 'n' });
    // @ts-expect-error the argument is a string, not a number
    implement(testContract, { ...handlers, 'test:count': (_e, n: number) => n });
  });
});
