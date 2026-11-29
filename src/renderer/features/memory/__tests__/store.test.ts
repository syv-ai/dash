import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMemory } from '@shared/types';

/* A project's memory, read again when its folder changes on disk. */

type Store = typeof import('../store');
type Platform = typeof import('@renderer/platform');
let store: Store;
let platform: Platform;

const memory = (dir: string, n = 0) =>
  ({ dir, exists: true, entries: [], n }) as unknown as ProjectMemory;
const ok = <T>(data: T) => Promise.resolve({ success: true as const, data });
function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let api: Record<'memoryGet' | 'on', ReturnType<typeof vi.fn>>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = {
    memoryGet: vi.fn(({ projectPath }: { projectPath: string }) =>
      ok(memory(`${projectPath}/mem`)),
    ),
    on: vi.fn(() => () => {}),
  };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
  platform = await import('@renderer/platform');
  store = await import('../store');
  stops.push(platform.runInit(store.memoryModule.init));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const hold = (path: string) => stops.push(store.projectMemory.subscribe(path, () => {}));

describe('memory store', () => {
  it("a change to the project's memory folder reads it again; another folder's does not", async () => {
    hold('/p');
    await settle();
    api.memoryGet.mockClear();
    platform.bus.emit('memory:changed', { projectId: 'q', dir: '/q/mem' });
    platform.bus.emit('memory:changed', { projectId: 'p', dir: '/p/mem' });
    await settle();
    expect(api.memoryGet.mock.calls).toEqual([[{ projectPath: '/p' }]]);
  });

  it('a project whose memory has not loaded reads on any change', async () => {
    const first = later<{ success: true; data: ProjectMemory }>();
    api.memoryGet.mockReturnValueOnce(first.promise);
    hold('/p');
    platform.bus.emit('memory:changed', { projectId: 'x', dir: '/x' });
    await settle();
    expect(api.memoryGet).toHaveBeenCalledTimes(2);
    first.resolve({ success: true, data: memory('/old') });
    await settle();
    expect(store.projectMemory.get('/p').data?.dir).toBe('/p/mem');
  });

  it('a failed read is an error, with main’s message or a fallback', async () => {
    api.memoryGet.mockResolvedValueOnce({ success: false, error: 'denied' });
    api.memoryGet.mockResolvedValueOnce({ success: false });
    hold('/a');
    hold('/b');
    await settle();
    expect((store.projectMemory.get('/a').error as Error).message).toBe('denied');
    expect((store.projectMemory.get('/b').error as Error).message).toBe('Could not read memory');
  });

  it('shown memories are marked seen as they show, and on a new read of their own path only', async () => {
    const { useRuntime } = await import('@renderer/state/runtime');
    const markMemorySeen = vi.fn();
    useRuntime.setState({ markMemorySeen } as never);
    const release = store.memorySeen.acquire({ projectId: 'p', projectPath: '/p' });
    expect(markMemorySeen.mock.calls).toEqual([['p']]);

    store.projectMemory.set('/q', memory('/q/mem'));
    expect(markMemorySeen).toHaveBeenCalledTimes(1);
    store.projectMemory.set('/p', memory('/p/mem', 1));
    expect(markMemorySeen.mock.calls).toEqual([['p'], ['p']]);

    release();
    await settle();
    store.projectMemory.set('/p', memory('/p/mem', 2));
    expect(markMemorySeen).toHaveBeenCalledTimes(2);
  });
});
