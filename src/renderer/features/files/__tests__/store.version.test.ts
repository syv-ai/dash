import { afterEach, expect, it, vi } from 'vitest';

/*
 * The version useTreeVersion reads: it moves when main says a folder's files
 * came, went or were renamed. Apart from store.test.ts, whose resetModules per
 * test would hand the hook a React bound to another harness.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);
// Zustand's own hook reads the real React: stand the store on the harness.
vi.mock('zustand', async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  type Init = import('zustand/vanilla').StateCreator<unknown>;
  const make = (init: Init) => harnessedStore(createStore(init) as never);
  return { create: (init?: Init) => (init ? make(init) : make) };
});

(globalThis as unknown as { window: unknown }).window = {
  electronAPI: { on: vi.fn(() => () => {}) },
};
const { renderHook, unmountAll } = await import('@renderer/platform/__tests__/helpers/hookHarness');
const { bus, runInit } = await import('@renderer/platform');
const { filesModule, useTreeVersion } = await import('../store');

const stop = runInit(filesModule.init);
afterEach(() => {
  unmountAll();
  stop();
  delete (globalThis as unknown as { window?: unknown }).window;
});

it('a tree change moves the version of its folder only', () => {
  const r = renderHook(() => useTreeVersion('/r', false));
  const other = renderHook(() => useTreeVersion('/other', false));
  expect(r.result).toBe(0);
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/other' });
  expect(r.result).toBe(2);
  expect(other.result).toBe(1);
});
