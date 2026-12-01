import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Done = (err: Error | null) => void;
const ran = vi.hoisted(() => [] as { file: string; args: string[]; done: Done }[]);
vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], _opts: unknown, done: Done) => {
    ran.push({ file, args, done });
  },
}));

import { killPidTree, killTree } from '../killTree';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onPlatform = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

beforeEach(() => {
  ran.length = 0;
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  vi.restoreAllMocks();
});

describe('killTree', () => {
  it('kills the child itself off Windows', () => {
    onPlatform('linux');
    const child = { pid: 7, kill: vi.fn(() => true) };
    killTree(child);
    expect(child.kill).toHaveBeenCalledOnce();
    expect(ran).toEqual([]);
  });

  it('on Windows ends the whole tree with taskkill, not the root alone', () => {
    onPlatform('win32');
    const child = { pid: 7, kill: vi.fn(() => true) };
    killTree(child);
    expect(ran.map((r) => [r.file, r.args])).toEqual([['taskkill', ['/pid', '7', '/T', '/F']]]);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('on Windows falls back to the root when taskkill fails', () => {
    onPlatform('win32');
    const child = { pid: 7, kill: vi.fn(() => true) };
    killTree(child);
    ran[0]!.done(new Error('taskkill failed'));
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('on Windows kills the root when it has no pid to name the tree by', () => {
    onPlatform('win32');
    const child = { pid: undefined, kill: vi.fn(() => true) };
    killTree(child);
    expect(ran).toEqual([]);
    expect(child.kill).toHaveBeenCalledOnce();
  });
});

describe('killPidTree', () => {
  it('sends SIGTERM off Windows, and survives a pid already gone', () => {
    onPlatform('darwin');
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('ESRCH');
    });
    expect(() => killPidTree(4242)).not.toThrow();
    expect(kill).toHaveBeenCalledWith(4242, 'SIGTERM');
  });

  it('on Windows ends the tree with taskkill', () => {
    onPlatform('win32');
    const kill = vi.spyOn(process, 'kill');
    killPidTree(4242);
    expect(ran.map((r) => r.args)).toEqual([['/pid', '4242', '/T', '/F']]);
    expect(kill).not.toHaveBeenCalled();
  });
});
