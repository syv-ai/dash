import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Done = (err: Error | null, stdout: string, stderr: string) => void;
type Spawned = { file: string; args: string[]; opts: Record<string, unknown>; done: Done };
const spawned = vi.hoisted(() => [] as Spawned[]);
vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], opts: Record<string, unknown>, done: Done) => {
    spawned.push({ file, args, opts, done });
    return { pid: 4242, exitCode: null, signalCode: null };
  },
}));

import { execCli } from '../cliExec';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
function onPlatform(name: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { ...platform, value: name });
}

beforeEach(() => {
  spawned.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  vi.useRealTimers();
});

const taskkills = () => spawned.filter((s) => s.file === 'taskkill');

describe('execCli', () => {
  it('lets Node kill the CLI itself on its timeout or signal off Windows', async () => {
    onPlatform('darwin');
    const signal = new AbortController().signal;
    const run = execCli('/bin/claude', ['agents'], { timeout: 15_000, signal });
    expect(spawned[0]).toMatchObject({
      file: '/bin/claude',
      args: ['agents'],
      opts: { timeout: 15_000, signal },
    });
    spawned[0]!.done(null, 'out', '');
    expect(await run).toEqual({ stdout: 'out', stderr: '' });
  });

  it("on Windows kills cmd.exe's whole process tree when the call is aborted", async () => {
    onPlatform('win32');
    const abort = new AbortController();
    const run = execCli('cmd.exe', ['/c', 'claude.cmd', '--bg'], {
      timeout: 60_000,
      signal: abort.signal,
    });
    const refused = expect(run).rejects.toThrow();
    // Node must not kill cmd.exe alone first: its claude would be orphaned
    // out of the tree taskkill walks.
    expect(spawned[0]!.opts.signal).toBeUndefined();
    expect(spawned[0]!.opts.timeout).toBeUndefined();
    abort.abort();
    expect(taskkills().map((s) => s.args)).toEqual([['/pid', '4242', '/T', '/F']]);
    spawned[0]!.done(Object.assign(new Error('exit 1'), { code: 1 }), '', '');
    await refused;
  });

  it("on Windows kills cmd.exe's whole process tree on the timeout, as a killed call", async () => {
    onPlatform('win32');
    const run = execCli('cmd.exe', ['/c', 'claude.cmd', 'logs', 'j'], { timeout: 15_000 });
    const refused = expect(run).rejects.toMatchObject({ killed: true, stdout: 'partial' });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(taskkills()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(taskkills().map((s) => s.args)).toEqual([['/pid', '4242', '/T', '/F']]);
    spawned[0]!.done(new Error('exit 1'), 'partial', '');
    await refused;
  });

  it('on Windows kills nothing once the call has finished', async () => {
    onPlatform('win32');
    const abort = new AbortController();
    const run = execCli('cmd.exe', ['/c', 'claude.cmd', 'stop', 'j'], {
      timeout: 15_000,
      signal: abort.signal,
    });
    spawned[0]!.done(null, '', '');
    await run;
    abort.abort();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(taskkills()).toEqual([]);
  });
});
