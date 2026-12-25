import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMemory } from '@shared/memory';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import '../store';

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

let api: Record<
  'memory:get' | 'memory:newCounts' | 'memory:markSeen' | 'on',
  ReturnType<typeof vi.fn>
>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = {
    'memory:get': vi.fn(({ projectPath }: { projectPath: string }) =>
      ok(memory(`${projectPath}/mem`)),
    ),
    'memory:newCounts': vi.fn(() => ok({ p1: 2, p2: 0 })),
    'memory:markSeen': vi.fn(() => ok({ seenBefore: 100 })),
    on: vi.fn(() => () => {}),
  };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: withChannels(api) };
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
    api['memory:get'].mockClear();
    platform.bus.emit('memory:changed', { projectId: 'q', dir: '/q/mem' });
    platform.bus.emit('memory:changed', { projectId: 'p', dir: '/p/mem' });
    await settle();
    expect(api['memory:get'].mock.calls).toEqual([[{ projectPath: '/p' }]]);
  });

  it('a project whose memory has not loaded reads on any change', async () => {
    const first = later<{ success: true; data: ProjectMemory }>();
    api['memory:get'].mockReturnValueOnce(first.promise);
    hold('/p');
    platform.bus.emit('memory:changed', { projectId: 'x', dir: '/x' });
    await settle();
    expect(api['memory:get']).toHaveBeenCalledTimes(2);
    first.resolve({ success: true, data: memory('/old') });
    await settle();
    expect(store.projectMemory.get('/p').data?.dir).toBe('/p/mem');
  });

  it('a failed read is an error, with main’s message', async () => {
    api['memory:get'].mockResolvedValueOnce({ success: false, error: 'denied', code: 'UNKNOWN' });
    hold('/a');
    await settle();
    expect((store.projectMemory.get('/a').error as Error).message).toBe('denied');
  });

  it('shown memories are marked seen as they show, and on a new read of their own path only', async () => {
    const markMemorySeen = vi.fn(() => Promise.resolve(null));
    store.useMemoryBadges.setState({ markSeen: markMemorySeen });
    const release = store.memorySeen.acquire({
      projectId: 'p',
      projectPath: '/p',
      surface: 'task',
    });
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

describe('what was new at a look', () => {
  const seenBefore = () => store.useMemoryBadges.getState().seenBefore.p ?? null;

  it('stays known while the memories show, over new reads, and goes with them', async () => {
    const release = store.memorySeen.acquire({
      projectId: 'p',
      projectPath: '/p',
      surface: 'task',
    });
    await settle();
    expect(seenBefore()).toBe(100);

    // The look itself is what main answers from now on.
    api['memory:markSeen'].mockReturnValue(ok({ seenBefore: 200 }));
    store.projectMemory.set('/p', memory('/p/mem', 1));
    await settle();
    expect(api['memory:markSeen']).toHaveBeenCalledTimes(2);
    expect(seenBefore()).toBe(100);

    release();
    await settle();
    expect(seenBefore()).toBeNull();
    stops.push(store.memorySeen.acquire({ projectId: 'p', projectPath: '/p', surface: 'task' }));
    await settle();
    expect(seenBefore()).toBe(200);
  });
});

describe('new-memory badges', () => {
  it('loads the counts on init and takes each pushed count', async () => {
    await vi.waitFor(() =>
      expect(store.useMemoryBadges.getState().newCounts).toEqual({ p1: 2, p2: 0 }),
    );
    platform.bus.emit('memory:newCount', { projectId: 'p2', count: 1 });
    expect(store.useMemoryBadges.getState().newCounts).toEqual({ p1: 2, p2: 1 });
  });

  it('markSeen clears the badge and records the look in main', async () => {
    await vi.waitFor(() => expect(api['memory:newCounts']).toHaveBeenCalled());
    await Promise.resolve();
    store.useMemoryBadges.setState({ newCounts: { p1: 4, p2: 1 } });
    await store.useMemoryBadges.getState().markSeen('p1');
    expect(store.useMemoryBadges.getState().newCounts).toEqual({ p1: 0, p2: 1 });
    expect(api['memory:markSeen']).toHaveBeenCalledWith({ projectId: 'p1' });
  });
});
