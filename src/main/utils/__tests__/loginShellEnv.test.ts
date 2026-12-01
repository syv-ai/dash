import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { launchEnv, loginShellEnv } from '../loginShellEnv';

let tmp: string;

/** A stand-in login shell: it checks its flags, runs `before`, then the command it was given. */
function fakeShell(before: string): string {
  const shell = path.join(tmp, 'shell');
  const script =
    '#!/bin/sh\n' +
    '[ "$1 $2 $3" = "-i -l -c" ] || exit 1\n' +
    `${before}\n` +
    'exec /bin/sh -c "$4"\n';
  fs.writeFileSync(shell, script, { mode: 0o755 });
  return shell;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'login-shell-env-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('loginShellEnv', () => {
  it("takes PATH and VISUAL from the profile's environment, past what it prints", () => {
    const shell = fakeShell(
      "echo 'PATH=/from/motd'\nexport PATH=/a:/b VISUAL='code --wait' EDITOR=vim",
    );
    expect(loginShellEnv(shell)).toEqual({ PATH: '/a:/b', VISUAL: 'code --wait' });
  });

  it('is null without a shell, or when the shell fails', () => {
    expect(loginShellEnv(null)).toBeNull();
    expect(loginShellEnv(path.join(tmp, 'missing'))).toBeNull();
    expect(loginShellEnv(fakeShell('exit 3'))).toBeNull();
  });

  it('ends a shell that ignores SIGTERM at the timeout', () => {
    const started = Date.now();
    expect(loginShellEnv(fakeShell("trap '' TERM\nsleep 5"))).toBeNull();
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('runs a real shell', () => {
    expect(loginShellEnv('/bin/sh')?.PATH).toEqual(expect.stringContaining('/'));
  });
});

describe('launchEnv', () => {
  const shell = { PATH: '/opt/homebrew/bin:/usr/bin', VISUAL: 'code --wait' };
  const readShell = vi.fn(() => shell);

  beforeEach(() => readShell.mockClear());

  it('keeps the PATH of a terminal launch, or one that opts out, as given, ahead of the additions', () => {
    for (const marker of [{ TERM: 'xterm-256color' }, { DASH_SKIP_SHELL_ENV: '1' }]) {
      const env = { ...marker, PATH: '/stubs:/usr/bin' };
      expect(launchEnv(env, 'darwin', ['/usr/local/bin'], readShell)).toEqual({
        PATH: '/stubs:/usr/bin:/usr/local/bin',
      });
    }
    expect(readShell).not.toHaveBeenCalled();
  });

  it("puts a GUI launch's login-shell PATH first and takes its VISUAL, even with SHLVL set", () => {
    // The AppImage's AppRun is bash, so a Linux GUI launch has SHLVL.
    const env = { PATH: '/usr/bin:/bin', SHLVL: '0' };
    expect(launchEnv(env, 'darwin', ['/usr/local/bin'], readShell)).toEqual({
      PATH: '/opt/homebrew/bin:/usr/bin:/bin:/usr/local/bin',
      VISUAL: 'code --wait',
    });
  });

  it("keeps a GUI launch's own VISUAL, and its PATH when the shell can't be read", () => {
    const env = { PATH: '/usr/bin', VISUAL: 'zed' };
    expect(launchEnv(env, 'linux', [], () => null)).toEqual({ PATH: '/usr/bin', VISUAL: 'zed' });
    expect(launchEnv(env, 'linux', [], readShell).VISUAL).toBe('zed');
  });

  it('never reads a shell on Windows', () => {
    expect(launchEnv({ PATH: 'C:\\bin' }, 'win32', ['C:\\npm'], readShell)).toEqual({
      PATH: 'C:\\bin;C:\\npm',
    });
    expect(readShell).not.toHaveBeenCalled();
  });
});
