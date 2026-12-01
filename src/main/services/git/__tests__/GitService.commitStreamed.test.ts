import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  taskkills: [] as string[][],
  child: null as null | (EventEmitter & { pid: number; kill: ReturnType<typeof vi.fn> }),
}));
vi.mock('child_process', async (actual) => ({
  ...(await actual<typeof import('child_process')>()),
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      exitCode: null,
      signalCode: null,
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

type Closed = Parameters<Parameters<typeof GitService.commitStreamed>[4]>[0];
const commit = (onClose: (r: Closed) => void = () => {}) =>
  GitService.commitStreamed('/repo', 'msg', {}, () => {}, onClose);

describe('commitStreamed cancel', () => {
  it('on Windows ends git and the hooks under it with taskkill', () => {
    onPlatform('win32');
    commit().cancel();
    expect(fake.taskkills).toEqual([['/pid', '4242', '/T', '/F']]);
    expect(fake.child!.kill).not.toHaveBeenCalled();
  });

  it('on Windows reports a cancelled commit as cancelled, though taskkill ends git with exit 1', () => {
    onPlatform('win32');
    const closed: Closed[] = [];
    commit((r) => closed.push(r)).cancel();
    fake.child!.emit('close', 1, null);
    expect(closed).toEqual([{ exitCode: 1, signal: null, cancelled: true }]);
  });

  it('reports a commit that ran to its end as not cancelled', () => {
    const closed: Closed[] = [];
    commit((r) => closed.push(r));
    fake.child!.emit('close', 1, null);
    expect(closed).toEqual([{ exitCode: 1, signal: null, cancelled: false }]);
  });

  it('reports a commit that landed just before the cancel reached it as landed', () => {
    const closed: Closed[] = [];
    commit((r) => closed.push(r)).cancel();
    fake.child!.emit('close', 0, null);
    expect(closed).toEqual([{ exitCode: 0, signal: null, cancelled: false }]);
  });

  it('kills git itself off Windows', () => {
    onPlatform('darwin');
    commit().cancel();
    expect(fake.taskkills).toEqual([]);
    expect(fake.child!.kill).toHaveBeenCalledOnce();
  });
});
