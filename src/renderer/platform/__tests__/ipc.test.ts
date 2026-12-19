import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bus, installElectronApiStub, ipc, IpcFailure, request, unwrap } from '../ipc';

type Handler = (...args: unknown[]) => void;

/** A `window.electronAPI` whose `on` records its listeners, as the preload's does. */
function installBridge() {
  const attached = new Map<string, Handler>();
  const on = vi.fn((channel: string, handler: Handler) => {
    attached.set(channel, handler);
    return () => void attached.delete(channel);
  });
  const api = { on };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
  return { api, on, attached };
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('ipc', () => {
  it('ipc() returns the current window.electronAPI at call time', () => {
    const first = installBridge().api;
    expect(ipc()).toBe(first);
    const second = installBridge().api;
    expect(ipc()).toBe(second);
  });
});

describe('unwrap', () => {
  it('unwrap returns data on success', () => {
    expect(unwrap({ success: true, data: [1, 2] })).toEqual([1, 2]);
    expect(unwrap<void>({ success: true })).toBeUndefined();
  });

  it('unwrap throws IpcFailure with the code', () => {
    const failed = { success: false, error: 'no such task', code: 'NOT_FOUND' } as const;
    expect(() => unwrap(failed)).toThrow(IpcFailure);
    expect(() => unwrap(failed)).toThrow(
      expect.objectContaining({ name: 'IpcFailure', message: 'no such task', code: 'NOT_FOUND' }),
    );
  });
});

describe('request', () => {
  it('invokes the channel with its arguments and answers the data', async () => {
    const invoke = vi.fn(async () => ({ success: true, data: { files: [] } }));
    (globalThis as unknown as { window: unknown }).window = { electronAPI: { invoke } };
    expect(await request('agent:scratchpad', { taskId: 't1' })).toEqual({ files: [] });
    expect(invoke).toHaveBeenCalledWith('agent:scratchpad', { taskId: 't1' });
  });

  it('throws the failure as an IpcFailure with its code', async () => {
    const invoke = async () => ({ success: false, error: 'Unknown task', code: 'NOT_FOUND' });
    (globalThis as unknown as { window: unknown }).window = { electronAPI: { invoke } };
    await expect(request('agent:scratchpad', { taskId: 't1' })).rejects.toMatchObject({
      name: 'IpcFailure',
      code: 'NOT_FOUND',
    });
  });
});

describe('bus', () => {
  let bridge: ReturnType<typeof installBridge>;
  beforeEach(() => {
    bridge = installBridge();
  });

  it('the first bus.on attaches one IPC listener, a second handler adds none', () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = bus.on('task:changed', first);
    const offSecond = bus.on('task:changed', second);
    expect(bridge.on).toHaveBeenCalledOnce();
    expect(bridge.on.mock.calls[0]![0]).toBe('task:changed');

    // What main sends reaches both handlers.
    bridge.attached.get('task:changed')!({ projectId: 'p1' });
    expect(first).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(second).toHaveBeenCalledWith({ projectId: 'p1' });
    offFirst();
    offSecond();
  });

  it('the last handler leaving detaches it', () => {
    const offFirst = bus.on('project:changed', () => {});
    const offSecond = bus.on('project:changed', () => {});
    offFirst();
    expect(bridge.attached.has('project:changed')).toBe(true);
    offSecond();
    expect(bridge.attached.has('project:changed')).toBe(false);
    expect(bus.counts()).toEqual({});
  });

  it('pty:data:<id> channels attach and detach per id', () => {
    const one = vi.fn();
    const two = vi.fn();
    const offOne = bus.on('pty:data:t1', one);
    const offTwo = bus.on('pty:data:t2', two);
    expect(bridge.on.mock.calls.map(([channel]) => channel)).toEqual([
      'pty:data:t1',
      'pty:data:t2',
    ]);

    bridge.attached.get('pty:data:t1')!('out');
    expect(one).toHaveBeenCalledWith('out');
    expect(two).not.toHaveBeenCalled();

    offOne();
    expect([...bridge.attached.keys()]).toEqual(['pty:data:t2']);
    offTwo();
    expect(bridge.attached.size).toBe(0);
  });
});

describe('installElectronApiStub', () => {
  it('answers invokes with a failed response and never fires a subscription', async () => {
    (globalThis as unknown as { window: unknown }).window = {};
    installElectronApiStub();
    expect(await ipc().invoke('project:list')).toEqual({
      success: false,
      error: 'No main process',
      code: 'UNKNOWN',
    });
    expect(ipc().getHomeDir()).toBe('');
    expect(ipc().on('task:changed', () => {})()).toBeUndefined();
  });

  it('is not a thenable, so it can be awaited or resolved as itself', async () => {
    (globalThis as unknown as { window: unknown }).window = {};
    installElectronApiStub();
    expect((ipc() as unknown as { then?: unknown }).then).toBeUndefined();
    expect(await Promise.resolve(ipc())).toBe(ipc());
  });

  it("leaves the preload's bridge alone", () => {
    const { api } = installBridge();
    installElectronApiStub();
    expect(ipc()).toBe(api);
  });
});
