import { describe, it, expect, vi, beforeAll } from 'vitest';
import { EventEmitter } from 'events';

// A stub ipcRenderer (an EventEmitter, as the real one is) and a contextBridge
// that captures the exposed API, so the preload's listeners run in plain node.
const { ipc, exposed } = vi.hoisted(() => ({
  ipc: { current: null as unknown as import('events').EventEmitter },
  exposed: {} as Record<string, unknown>,
}));

vi.mock('electron', () => {
  ipc.current = Object.assign(new EventEmitter(), { invoke: vi.fn(), send: vi.fn() });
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
    invoke: (channel: string, ...args: unknown[]) => unknown;
    send: (channel: string, ...args: unknown[]) => void;
    on: (channel: string, handler: (...args: unknown[]) => void) => Unsub;
  };
const renderer = () =>
  ipc.current as unknown as Record<'invoke' | 'send', ReturnType<typeof vi.fn>>;

const page = new EventTarget();

beforeAll(async () => {
  vi.stubGlobal('window', page);
  await import('../preload');
});

describe('messages to the window', () => {
  it("lets its own through, and stops another window's before any listener of the page's", () => {
    const heard = vi.fn();
    page.addEventListener('message', heard, true);
    const from = (source: unknown) => Object.assign(new Event('message'), { source });
    page.dispatchEvent(from({}));
    page.dispatchEvent(from(null));
    expect(heard).not.toHaveBeenCalled();
    page.dispatchEvent(from(page));
    expect(heard).toHaveBeenCalledOnce();
  });
});

describe('preload listen', () => {
  it('forwards the payload without the IPC event, and unsubscribes', () => {
    const cb = vi.fn();
    const off = api().on('task:changed', cb);
    ipc.current.emit('task:changed', {}, { projectId: 'p1' });
    expect(cb).toHaveBeenCalledWith({ projectId: 'p1' });
    off();
    ipc.current.emit('task:changed', {}, { projectId: 'p2' });
    expect(cb).toHaveBeenCalledOnce();
    expect(ipc.current.listenerCount('task:changed')).toBe(0);
  });

  it('works for payload-less channels', () => {
    const cb = vi.fn();
    const off = api().on('project:changed', cb);
    ipc.current.emit('project:changed', {});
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
    expect(() => api().on('project:list', vi.fn())).toThrow(/Not a channel main sends/);
    expect(ipc.current.listenerCount('project:list')).toBe(0);
  });
});

describe('preload invoke and send', () => {
  beforeAll(async () => {
    await import('../preload');
  });

  it('passes a domain:name channel and its arguments to main', () => {
    api().invoke('watch:hold', { kind: 'health' });
    api().send('settings:push', { isDark: true });
    expect(renderer().invoke).toHaveBeenCalledWith('watch:hold', { kind: 'health' });
    expect(renderer().send).toHaveBeenCalledWith('settings:push', { isDark: true });
  });

  it.each(['pty:data:a', 'watch', 'Watch:hold', 'watch:hold ', '../x:y'])(
    'refuses %j, which is not a channel name',
    (name) => {
      renderer().invoke.mockClear();
      renderer().send.mockClear();
      expect(() => api().invoke(name)).toThrow(/Not a channel/);
      expect(() => api().send(name)).toThrow(/Not a channel/);
      expect(renderer().invoke).not.toHaveBeenCalled();
      expect(renderer().send).not.toHaveBeenCalled();
    },
  );
});
