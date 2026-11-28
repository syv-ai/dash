import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The all-files tree's watch on main, ref-counted per folder, and the version
 * that moves when main says the folder's files came, went or were renamed.
 */

type Store = typeof import('../store');
type Platform = typeof import('@renderer/platform');
let store: Store;
let platform: Platform;

const ok = () => Promise.resolve({ success: true as const, data: undefined });
let api: {
  editorWatchTree: ReturnType<typeof vi.fn>;
  editorUnwatchTree: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
};
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = { editorWatchTree: vi.fn(ok), editorUnwatchTree: vi.fn(ok), on: vi.fn(() => () => {}) };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
  platform = await import('@renderer/platform');
  store = await import('../store');
  stops.push(platform.runInit(store.filesModule.init));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('files store: the tree watch', () => {
  it('the tree watch is ref-counted', async () => {
    const a = store.treeWatch.acquire('/r');
    const b = store.treeWatch.acquire('/r');
    await settle();
    expect(api.editorWatchTree.mock.calls).toEqual([[{ cwd: '/r' }]]);
    a();
    await settle();
    expect(api.editorUnwatchTree).not.toHaveBeenCalled();
    b();
    await settle();
    expect(api.editorUnwatchTree.mock.calls).toEqual([[{ cwd: '/r' }]]);
  });

  it('a remount in the same tick keeps the watch', async () => {
    store.treeWatch.acquire('/r')();
    store.treeWatch.acquire('/r');
    await settle();
    expect(api.editorWatchTree).toHaveBeenCalledTimes(1);
    expect(api.editorUnwatchTree).not.toHaveBeenCalled();
  });

  it('a tree change moves the version of its folder only', () => {
    expect(store.treeVersion('/r')).toBe(0);
    platform.bus.emit('editor:treeChanged', { cwd: '/r' });
    platform.bus.emit('editor:treeChanged', { cwd: '/r' });
    platform.bus.emit('editor:treeChanged', { cwd: '/other' });
    expect(store.treeVersion('/r')).toBe(2);
    expect(store.treeVersion('/other')).toBe(1);
  });

  it('teardown drops the subscription', () => {
    stops.splice(0).forEach((stop) => stop());
    expect(platform.bus.counts()).toEqual({});
  });
});
