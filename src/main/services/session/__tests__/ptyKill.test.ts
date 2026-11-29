import * as pty from 'node-pty';
import { describe, expect, it, vi } from 'vitest';
import { gracefulKillProc, ptySignal } from '../ptyManager';

function fakeProc() {
  let exit: ((e: { exitCode: number; signal?: number }) => void) | undefined;
  const kill = vi.fn<(signal?: string) => void>();
  return {
    kill,
    onExit: (l: (e: { exitCode: number; signal?: number }) => void) => {
      exit = l;
      return { dispose: () => {} };
    },
    exit: () => exit?.({ exitCode: 0 }),
  };
}

describe('ptySignal', () => {
  it('names the signal on POSIX and none on Windows, where node-pty throws on any', () => {
    expect(ptySignal('SIGHUP', 'darwin')).toBe('SIGHUP');
    expect(ptySignal('SIGKILL', 'linux')).toBe('SIGKILL');
    expect(ptySignal('SIGHUP', 'win32')).toBeUndefined();
  });
});

describe('gracefulKillProc', () => {
  it('on POSIX sends SIGHUP, then SIGKILL when the process outlives the timeout', async () => {
    vi.useFakeTimers();
    const p = fakeProc();
    const done = gracefulKillProc(p, 100, 'linux');
    expect(p.kill).toHaveBeenLastCalledWith('SIGHUP');
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(p.kill).toHaveBeenLastCalledWith('SIGKILL');
    vi.useRealTimers();
  });

  it('on Windows kills once with no signal and still settles without an exit event', async () => {
    vi.useFakeTimers();
    const p = fakeProc();
    const done = gracefulKillProc(p, 100, 'win32');
    expect(p.kill).toHaveBeenCalledTimes(1);
    expect(p.kill).toHaveBeenCalledWith(undefined);
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(p.kill).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('settles on exit', async () => {
    const p = fakeProc();
    const done = gracefulKillProc(p, 10_000, 'darwin');
    p.exit();
    await expect(done).resolves.toBeUndefined();
  });

  it.runIf(process.platform !== 'win32')(
    'ends an interactive shell well inside the grace window',
    async () => {
      // Interactive shells ignore SIGTERM, so a SIGTERM'd one sat out the window.
      const shell = pty.spawn('/bin/bash', ['--norc', '--noprofile', '-i'], {
        env: { PATH: process.env.PATH ?? '', PS1: 'ready$ ' },
      });
      await new Promise<void>((resolve) => {
        const sub = shell.onData((data) => {
          if (data.includes('ready$')) {
            sub.dispose();
            resolve();
          }
        });
      });
      const start = Date.now();
      await gracefulKillProc(shell, 3_000);
      expect(Date.now() - start).toBeLessThan(1_000);
    },
  );
});
