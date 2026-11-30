import { afterEach, expect, it, vi } from 'vitest';

// The version useTreeVersion reads: it moves when main says a folder's files
// came, went or were renamed.

(globalThis as unknown as { window: unknown }).window = {
  electronAPI: { on: vi.fn(() => () => {}) },
};
const { bus, runInit } = await import('@renderer/platform');
const { filesModule, useVersions } = await import('../store');

const stop = runInit(filesModule.init);
afterEach(() => {
  stop();
  delete (globalThis as unknown as { window?: unknown }).window;
});

it('a tree change moves the version of its folder only', () => {
  const version = (cwd: string) => useVersions.getState().byCwd[cwd] ?? 0;
  expect(version('/r')).toBe(0);
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/other' });
  expect(version('/r')).toBe(2);
  expect(version('/other')).toBe(1);
});
