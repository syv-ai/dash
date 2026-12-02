import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The all-files tree's watch on main, ref-counted per folder (the version it
 * moves is in store.version.test.ts).
 */

type Store = typeof import('../store');
type Platform = typeof import('@renderer/platform');
let store: Store;
let platform: Platform;

const ok = () => Promise.resolve({ success: true as const, data: undefined });
let api: {
  watchHold: ReturnType<typeof vi.fn>;
  watchRelease: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
};
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = { watchHold: vi.fn(ok), watchRelease: vi.fn(ok), on: vi.fn(() => () => {}) };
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
    expect(api.watchHold.mock.calls).toEqual([[{ kind: 'tree', cwd: '/r' }]]);
    a();
    await settle();
    expect(api.watchRelease).not.toHaveBeenCalled();
    b();
    await settle();
    expect(api.watchRelease.mock.calls).toEqual([[{ kind: 'tree', cwd: '/r' }]]);
  });

  it('a remount in the same tick keeps the watch', async () => {
    store.treeWatch.acquire('/r')();
    store.treeWatch.acquire('/r');
    await settle();
    expect(api.watchHold).toHaveBeenCalledTimes(1);
    expect(api.watchRelease).not.toHaveBeenCalled();
  });

  it('a refused hold holds nothing, so letting go releases nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.watchHold.mockResolvedValue({ success: false, error: 'No Dash task', code: 'NOT_FOUND' });
    const release = store.treeWatch.acquire('/r');
    await settle();
    release();
    await settle();
    expect(api.watchRelease).not.toHaveBeenCalled();
  });

  it('teardown drops the subscription', () => {
    stops.splice(0).forEach((stop) => stop());
    expect(platform.bus.counts()).toEqual({});
  });
});
