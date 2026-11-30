import { describe, expect, it, vi } from 'vitest';
import type { IpcMain } from 'electron';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { createReportKey } from '../reportKey';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

/** A test channel merged the way the IPC-merge steps merge theirs: the op rides in the request. */
type TestWires = { 'test:index': [request: { cwd: string; op: 'stage' | 'unstage' }] };
const keyed = createReportKey<TestWires>({
  'test:index': { op: (request) => request.op, ops: ['stage', 'unstage'] },
});

function fakeIpc() {
  const handlers = new Map<string, Listener>();
  const ipc = {
    handle: (channel: string, listener: Listener) => void handlers.set(channel, listener),
  } as unknown as Pick<IpcMain, 'handle'>;
  const sink = { failure: vi.fn(), exception: vi.fn() };
  instrumentIpcHandlers(ipc, sink, keyed);
  return { ipc, handlers, sink };
}

describe('instrumentIpcHandlers', () => {
  it('passes a success through and reports nothing', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    ipc.handle('git:status', () => ({ success: true, data: 1 }));
    expect(await handlers.get('git:status')!({})).toEqual({ success: true, data: 1 });
    expect(sink.failure).not.toHaveBeenCalled();
  });

  it('counts a failure response by channel and code, and returns it unchanged', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    const failure = { success: false, error: 'secret path', code: 'NOT_FOUND' };
    ipc.handle('git:push', async () => failure);
    expect(await handlers.get('git:push')!({})).toBe(failure);
    expect(sink.failure).toHaveBeenCalledWith('git:push', 'NOT_FOUND');
  });

  it('reports a throw as an exception and rethrows it', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    const err = new Error('boom');
    ipc.handle('pty:startDirect', () => {
      throw err;
    });
    await expect(handlers.get('pty:startDirect')!({})).rejects.toBe(err);
    expect(sink.exception).toHaveBeenCalledWith(err, 'pty:startDirect');
  });

  it("leaves telemetry's own channels alone", async () => {
    const { ipc, handlers, sink } = fakeIpc();
    ipc.handle('telemetry:capture', () => ({ success: false }));
    await handlers.get('telemetry:capture')!({});
    expect(sink.failure).not.toHaveBeenCalled();
  });

  it('reports a failure on a keyed channel by channel#op and code', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    ipc.handle('test:index', () => ({ success: false, code: 'NOT_FOUND' }));
    await handlers.get('test:index')!({}, { cwd: '/repo', op: 'unstage' });
    expect(sink.failure).toHaveBeenCalledWith('test:index#unstage', 'NOT_FOUND');
  });

  it('reports a throw on a keyed channel by channel#op and rethrows it', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    const err = new Error('boom');
    ipc.handle('test:index', () => {
      throw err;
    });
    await expect(handlers.get('test:index')!({}, { cwd: '/repo', op: 'stage' })).rejects.toBe(err);
    expect(sink.exception).toHaveBeenCalledWith(err, 'test:index#stage');
  });

  it('reports the bare channel for an op outside the allow-list or an argument its reader cannot read', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    ipc.handle('test:index', () => ({ success: false, code: 'VALIDATION' }));
    const listener = handlers.get('test:index')!;
    await listener({}, { cwd: '/repo', op: '/Users/someone/secret' });
    await listener({});
    expect(sink.failure.mock.calls).toEqual([
      ['test:index', 'VALIDATION'],
      ['test:index', 'VALIDATION'],
    ]);
  });

  it('reports a channel with no row by its name, whatever its arguments', async () => {
    const { ipc, handlers, sink } = fakeIpc();
    ipc.handle('tokenStats:getGlobal', () => ({ success: false, code: 'UNKNOWN' }));
    await handlers.get('tokenStats:getGlobal')!({}, { op: 'stage' });
    expect(sink.failure).toHaveBeenCalledWith('tokenStats:getGlobal', 'UNKNOWN');
  });

  it("rejects an allowed op that isn't one of the argument's literals", () => {
    createReportKey<TestWires>({
      // @ts-expect-error a typo of 'unstage'
      'test:index': { op: (request) => request.op, ops: ['stage', 'unstge'] },
    });
  });
});
