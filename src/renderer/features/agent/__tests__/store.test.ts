import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskScratchpad } from '@shared/agent';

/* The Agent tab's scratchpad: a resource per task, and main's watch, ref-counted. */

type Store = typeof import('../store');
type Platform = typeof import('@renderer/platform');
let store: Store;
let platform: Platform;

const pad = (dir: string) =>
  ({ dir, exists: true, listing: { files: [], dirs: [] } }) as unknown as TaskScratchpad;
const ok = <T>(data: T) => Promise.resolve({ success: true as const, data });
function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let api: Record<'agentScratchpad' | 'watchHold' | 'watchRelease' | 'on', ReturnType<typeof vi.fn>>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  api = {
    agentScratchpad: vi.fn(({ taskId }: { taskId: string }) => ok(pad(`/pad/${taskId}`))),
    watchHold: vi.fn(() => ok(null)),
    watchRelease: vi.fn(() => ok(null)),
    on: vi.fn(() => () => {}),
  };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
  platform = await import('@renderer/platform');
  store = await import('../store');
  stops.push(platform.runInit(store.agentModule.init));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const hold = (taskId: string) => stops.push(store.scratchpad.subscribe(taskId, () => {}));
const dirOf = (taskId: string) => store.scratchpad.get(taskId).data?.dir;

describe('agent store', () => {
  it('scratchpad watch is ref-counted', async () => {
    const a = store.scratchpadWatch.acquire('t1');
    const b = store.scratchpadWatch.acquire('t1');
    await settle();
    expect(api.watchHold.mock.calls).toEqual([[{ kind: 'scratchpad', taskId: 't1' }]]);
    a();
    await settle();
    expect(api.watchRelease).not.toHaveBeenCalled();
    b();
    await settle();
    expect(api.watchRelease.mock.calls).toEqual([[{ kind: 'scratchpad', taskId: 't1' }]]);
  });

  it('a refused hold releases nothing, and the next holder asks again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.watchHold.mockResolvedValueOnce({ success: false, error: 'no session' });
    const a = store.scratchpadWatch.acquire('t1');
    await settle();
    a();
    await settle();
    expect(api.watchRelease).not.toHaveBeenCalled();
    store.scratchpadWatch.acquire('t1');
    await settle();
    expect(api.watchHold).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('a change reads the task again; another task’s change does not', async () => {
    hold('t1');
    await settle();
    api.agentScratchpad.mockClear();
    platform.bus.emit('agent:scratchpadChanged', { taskId: 't2' });
    platform.bus.emit('agent:scratchpadChanged', { taskId: 't1' });
    await settle();
    expect(api.agentScratchpad.mock.calls).toEqual([[{ taskId: 't1' }]]);
  });

  it('once the watch is up it reads again, for a change made before main watched', async () => {
    const watch = later<{ success: true; data: null }>();
    api.watchHold.mockReturnValue(watch.promise);
    hold('t1');
    store.scratchpadWatch.acquire('t1');
    await settle();
    api.agentScratchpad.mockReturnValue(ok(pad('/new')));
    watch.resolve({ success: true, data: null });
    await settle();
    expect(dirOf('t1')).toBe('/new');
  });

  it('never shows another task’s scratchpad, however late it lands', async () => {
    const slow = later<{ success: true; data: TaskScratchpad }>();
    api.agentScratchpad.mockReturnValueOnce(slow.promise);
    hold('t1');
    hold('t2');
    await settle();
    slow.resolve({ success: true, data: pad('/pad/t1') });
    await settle();
    expect(dirOf('t2')).toBe('/pad/t2');
    expect(dirOf('t1')).toBe('/pad/t1');
  });

  it('a failed read carries main’s error, never reading as no session', async () => {
    api.agentScratchpad.mockResolvedValue({ success: false, error: 'Unknown task' });
    hold('t1');
    await settle();
    const state = store.scratchpad.get('t1');
    expect(state).toMatchObject({ status: 'error', data: undefined });
    expect((state.error as Error).message).toBe('Unknown task');
  });
});
