import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

// The version useTreeVersion reads, and onTreeChanged's listeners: both move
// when main says a folder's files came, went or were renamed.

(globalThis as unknown as { window: unknown }).window = {
  electronAPI: { on: vi.fn(() => () => {}) },
};
const { bus, runInit } = await import('@renderer/platform');
const { filesModule, onTreeChanged, treeVersion } = await import('../store');

let stop = () => {};
beforeEach(() => {
  stop = runInit(filesModule.init);
});
afterEach(() => stop());
afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

it('a tree change moves the version of its folder only', () => {
  expect(treeVersion('/r')).toBe(0);
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/other' });
  expect(treeVersion('/r')).toBe(2);
  expect(treeVersion('/other')).toBe(1);
});

it('a tree change reaches who follows it, with its folder', () => {
  const heard: string[] = [];
  const off = onTreeChanged((cwd) => heard.push(cwd));
  bus.emit('editor:treeChanged', { cwd: '/r' });
  bus.emit('editor:treeChanged', { cwd: '/other' });
  off();
  bus.emit('editor:treeChanged', { cwd: '/r' });
  expect(heard).toEqual(['/r', '/other']);
});
