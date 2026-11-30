import { describe, it, expect, vi, beforeAll } from 'vitest';
import { EventEmitter } from 'events';

// A stub ipcRenderer (an EventEmitter, as the real one is) and a contextBridge
// that captures the exposed API, so the preload's listeners run in plain node.
const { ipc, exposed } = vi.hoisted(() => ({
  ipc: { current: null as unknown as import('events').EventEmitter },
  exposed: {} as Record<string, unknown>,
}));

vi.mock('electron', () => {
  ipc.current = new EventEmitter();
  return {
    ipcRenderer: ipc.current,
    contextBridge: {
      exposeInMainWorld: (key: string, api: unknown) => {
        exposed[key] = api;
      },
    },
    webUtils: { getPathForFile: () => '' },
  };
});

type Unsub = () => void;
const api = () =>
  exposed.electronAPI as {
    on: (channel: string, handler: (...args: unknown[]) => void) => Unsub;
  };

describe('preload listen', () => {
  beforeAll(async () => {
    await import('../preload');
  });

  it('forwards the payload without the IPC event, and unsubscribes', () => {
    const cb = vi.fn();
    const off = api().on('tasks:changed', cb);
    ipc.current.emit('tasks:changed', {}, { projectId: 'p1' });
    expect(cb).toHaveBeenCalledWith({ projectId: 'p1' });
    off();
    ipc.current.emit('tasks:changed', {}, { projectId: 'p2' });
    expect(cb).toHaveBeenCalledOnce();
    expect(ipc.current.listenerCount('tasks:changed')).toBe(0);
  });

  it('works for payload-less channels', () => {
    const cb = vi.fn();
    const off = api().on('projects:changed', cb);
    ipc.current.emit('projects:changed', {});
    expect(cb).toHaveBeenCalledOnce();
    off();
  });

  it('keeps per-id channels separate', () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = api().on('pty:data:a', a);
    const offB = api().on('pty:data:b', b);
    ipc.current.emit('pty:data:a', {}, 'hello');
    expect(a).toHaveBeenCalledWith('hello');
    expect(b).not.toHaveBeenCalled();
    offA();
    offB();
    expect(ipc.current.listenerCount('pty:data:a')).toBe(0);
  });

  it('refuses a channel main never sends', () => {
    expect(() => api().on('db:getProjects', vi.fn())).toThrow(/Not a channel main sends/);
    expect(ipc.current.listenerCount('db:getProjects')).toBe(0);
  });
});
