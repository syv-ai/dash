import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Done = (err: Error | null) => void;
const ran = vi.hoisted(() => [] as { file: string; args: string[]; done: Done }[]);
vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], _opts: unknown, done: Done) => {
    ran.push({ file, args, done });
  },
}));

import { endGroup, killPidTree, killTree } from '../killTree';

const live = (pid: number | undefined) => ({
  pid,
  exitCode: null as number | null,
  signalCode: null as NodeJS.Signals | null,
  kill: vi.fn(() => true),
});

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
    const child = live(7);
    killTree(child);
    expect(child.kill).toHaveBeenCalledOnce();
    expect(ran).toEqual([]);
  });

  it('on Windows ends the whole tree with taskkill, not the root alone', () => {
    onPlatform('win32');
    const child = live(7);
    killTree(child);
    expect(ran.map((r) => [r.file, r.args])).toEqual([['taskkill', ['/pid', '7', '/T', '/F']]]);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('on Windows falls back to the root when taskkill fails', () => {
    onPlatform('win32');
    const child = live(7);
    killTree(child);
    ran[0]!.done(new Error('taskkill failed'));
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('on Windows kills the root when it has no pid to name the tree by', () => {
    onPlatform('win32');
    const child = live(undefined);
    killTree(child);
    expect(ran).toEqual([]);
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('leaves a child that has exited alone, as its pid may name another process now', () => {
    onPlatform('win32');
    const exited = { ...live(7), exitCode: 0 };
    const signalled = { ...live(8), signalCode: 'SIGTERM' as const };
    killTree(exited);
    killTree(signalled);
    expect(ran).toEqual([]);
    expect(exited.kill).not.toHaveBeenCalled();
    expect(signalled.kill).not.toHaveBeenCalled();
  });
});

describe('endGroup', () => {
  it('on Windows ends the tree of a child that runs, then lets go of its output', async () => {
    onPlatform('win32');
    const [stdout, stderr] = [{ destroy: vi.fn() }, { destroy: vi.fn() }];
    const ended = endGroup({ ...live(7), stdout, stderr } as never);
    expect(ran.map((r) => r.args)).toEqual([['/pid', '7', '/T', '/F']]);
    expect(stdout.destroy).not.toHaveBeenCalled();
    ran[0]!.done(null);
    await ended;
    expect(stdout.destroy).toHaveBeenCalledOnce();
    expect(stderr.destroy).toHaveBeenCalledOnce();
  });
});

const errno = (code: string) => Object.assign(new Error(code), { code });

describe('killPidTree', () => {
  it('sends SIGTERM off Windows, and takes a pid already gone as stopped', async () => {
    onPlatform('darwin');
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw errno('ESRCH');
    });
    expect(await killPidTree(4242)).toBeNull();
    expect(kill).toHaveBeenCalledWith(4242, 'SIGTERM');
  });

  it('says why when the process may not be signalled', async () => {
    onPlatform('linux');
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw errno('EPERM');
    });
    expect(await killPidTree(1)).toMatch(/EPERM/);
  });

  it('on Windows ends the tree with taskkill', async () => {
    onPlatform('win32');
    const kill = vi.spyOn(process, 'kill');
    const done = killPidTree(4242);
    expect(ran.map((r) => r.args)).toEqual([['/pid', '4242', '/T', '/F']]);
    ran[0]!.done(null);
    expect(await done).toBeNull();
    expect(kill).not.toHaveBeenCalled();
  });

  it('on Windows says so when taskkill fails', async () => {
    onPlatform('win32');
    const done = killPidTree(4242);
    ran[0]!.done(new Error('Access is denied'));
    expect(await done).toMatch(/4242/);
  });
});
