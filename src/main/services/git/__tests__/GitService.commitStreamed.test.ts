import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  taskkills: [] as string[][],
  child: null as null | { pid: number; kill: ReturnType<typeof vi.fn> },
}));
vi.mock('child_process', async (actual) => ({
  ...(await actual<typeof import('child_process')>()),
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      kill: vi.fn(() => true),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    fake.child = child;
    return child;
  },
  execFile: (file: string, args: string[]) => {
    if (file === 'taskkill') fake.taskkills.push(args);
  },
}));

import { GitService } from '../GitService';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onPlatform = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

afterEach(() => {
  fake.taskkills = [];
  Object.defineProperty(process, 'platform', platform);
});

const commit = () =>
  GitService.commitStreamed(
    '/repo',
    'msg',
    {},
    () => {},
    () => {},
  );

describe('commitStreamed cancel', () => {
  it('on Windows ends git and the hooks under it with taskkill', () => {
    onPlatform('win32');
    commit().cancel();
    expect(fake.taskkills).toEqual([['/pid', '4242', '/T', '/F']]);
    expect(fake.child!.kill).not.toHaveBeenCalled();
  });

  it('kills git itself off Windows', () => {
    onPlatform('darwin');
    commit().cancel();
    expect(fake.taskkills).toEqual([]);
    expect(fake.child!.kill).toHaveBeenCalledOnce();
  });
});
