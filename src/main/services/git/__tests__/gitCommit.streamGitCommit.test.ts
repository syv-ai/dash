import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
      stdout: Object.assign(new EventEmitter(), { destroy: () => {} }),
      stderr: Object.assign(new EventEmitter(), { destroy: () => {} }),
    });
    fake.child = child;
    return child;
  },
  execFile: (file: string, args: string[]) => {
    if (file === 'taskkill') fake.taskkills.push(args);
  },
}));

import { streamGitCommit } from '../gitCommit';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onPlatform = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

// The fake's pid may name a real group on this machine: no signal may leave the test.
const signals = vi.spyOn(process, 'kill');
beforeEach(() => {
  signals.mockReset().mockImplementation(() => {
    throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
  });
});
afterEach(() => {
  fake.taskkills = [];
  Object.defineProperty(process, 'platform', platform);
});

type Closed = Parameters<Parameters<typeof streamGitCommit>[4]>[0];
const commit = (onClose: (r: Closed) => void = () => {}) =>
  streamGitCommit('/repo', 'msg', {}, () => {}, onClose);

describe('streamGitCommit cancel', () => {
  it('on Windows ends git and the hooks under it with taskkill', async () => {
    onPlatform('win32');
    (await commit()).cancel();
    expect(fake.taskkills).toEqual([['/pid', '4242', '/T', '/F']]);
    expect(fake.child!.kill).not.toHaveBeenCalled();
  });

  it('on Windows reports a cancelled commit as cancelled, though taskkill ends git with exit 1', async () => {
    onPlatform('win32');
    const closed: Closed[] = [];
    (await commit((r) => closed.push(r))).cancel();
    fake.child!.emit('close', 1, null);
    await vi.waitFor(() =>
      expect(closed).toEqual([
        { exitCode: 1, signal: null, cancelled: true, committed: null, hookFixes: [] },
      ]),
    );
  });

  it('reports a commit that ran to its end as not cancelled', async () => {
    const closed: Closed[] = [];
    await commit((r) => closed.push(r));
    fake.child!.emit('close', 1, null);
    await vi.waitFor(() =>
      expect(closed).toEqual([
        { exitCode: 1, signal: null, cancelled: false, committed: null, hookFixes: [] },
      ]),
    );
  });

  it('reports a commit that landed just before the cancel reached it as landed', async () => {
    const closed: Closed[] = [];
    (await commit((r) => closed.push(r))).cancel();
    fake.child!.emit('close', 0, null);
    await vi.waitFor(() =>
      expect(closed).toEqual([
        { exitCode: 0, signal: null, cancelled: false, committed: true, hookFixes: [] },
      ]),
    );
  });

  it('ignores a cancel once git has ended, though its outcome is still being read', async () => {
    const closed: Closed[] = [];
    const { cancel } = await commit((r) => closed.push(r));
    fake.child!.emit('close', 1, null);
    cancel();
    await vi.waitFor(() => expect(closed).toMatchObject([{ exitCode: 1, cancelled: false }]));
    expect(signals).not.toHaveBeenCalled();
    expect(fake.taskkills).toEqual([]);
  });
});
