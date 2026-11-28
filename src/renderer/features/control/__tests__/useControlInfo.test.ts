import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let api: { getControlInfo: ReturnType<typeof vi.fn> };
let useControlInfo: typeof import('../useControlInfo').useControlInfo;
type Harness = typeof import('@renderer/platform/__tests__/helpers/hookHarness');
let renderHook: Harness['renderHook'];
let unmountAll: Harness['unmountAll'];

const info = { supported: true, launcherPath: '/bin/dashctl' };
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  api = { getControlInfo: vi.fn(async () => ({ success: true, data: info })) };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
  // The module caches for the app's lifetime: each test starts cold.
  vi.resetModules();
  // The harness comes fresh too: the hook's React is the new instance.
  const harness = await import('@renderer/platform/__tests__/helpers/hookHarness');
  ({ renderHook, unmountAll } = harness);
  vi.doMock('react', () => harness.fakeReact);
  ({ useControlInfo } = await import('../useControlInfo'));
});
afterEach(() => {
  unmountAll();
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('useControlInfo', () => {
  it('is null until loaded, then the info', async () => {
    const h = renderHook(() => useControlInfo());
    expect(h.result).toBeNull();
    await settle();
    expect(h.result).toEqual(info);
  });

  it('fetches once for every caller, and a later mount has it at once', async () => {
    const a = renderHook(() => useControlInfo());
    const b = renderHook(() => useControlInfo());
    await settle();
    expect(a.result).toEqual(info);
    expect(b.result).toEqual(info);
    const c = renderHook(() => useControlInfo());
    expect(c.result).toEqual(info);
    expect(api.getControlInfo).toHaveBeenCalledTimes(1);
  });

  it('a failed or thrown load stays null', async () => {
    api.getControlInfo.mockResolvedValueOnce({ success: false, error: 'x' });
    const h = renderHook(() => useControlInfo());
    await settle();
    expect(h.result).toBeNull();
  });

  it('Today: a failed load is cached as the pending promise, so it is never asked again', async () => {
    api.getControlInfo.mockRejectedValueOnce(new Error('x'));
    renderHook(() => useControlInfo());
    await settle();
    const later = renderHook(() => useControlInfo());
    await settle();
    expect(later.result).toBeNull();
    expect(api.getControlInfo).toHaveBeenCalledTimes(1);
  });

  it('an answer that lands after unmount sets nothing', async () => {
    const h = renderHook(() => useControlInfo());
    h.unmount();
    await settle();
    expect(h.result).toBeNull();
  });
});
