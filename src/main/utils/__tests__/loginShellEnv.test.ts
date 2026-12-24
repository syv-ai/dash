import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  fixLaunchEnv,
  loginShellEnv,
  loginShellEnvAsync,
  setLaunchEnv,
  shellEnvFile,
  type LoginShellEnv,
} from '../loginShellEnv';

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

describe.skipIf(windowsLacks('a login shell'))('loginShellEnv', () => {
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

  it('reads the same off the thread, and is null when the shell fails', async () => {
    const shell = fakeShell("export PATH=/a:/b VISUAL='code --wait'");
    expect(await loginShellEnvAsync(shell)).toEqual({ PATH: '/a:/b', VISUAL: 'code --wait' });
    expect(await loginShellEnvAsync(fakeShell('exit 3'))).toBeNull();
  });
});

describe('fixLaunchEnv', () => {
  const shell = { PATH: '/opt/homebrew/bin:/usr/bin', VISUAL: 'code --wait' };
  const read = vi.fn(() => shell);
  const readAsync = vi.fn(() => Promise.resolve(shell));
  const memoryStore = (stored: LoginShellEnv | null) => ({
    load: () => stored,
    save: vi.fn<(saved: LoginShellEnv) => void>(),
  });

  /** Every environment `apply` got, in order. */
  async function fix(
    env: NodeJS.ProcessEnv,
    platform: NodeJS.Platform,
    additions: string[],
    store = memoryStore(null),
  ) {
    const applied: { PATH: string; VISUAL?: string }[] = [];
    const fixing = fixLaunchEnv({
      env,
      platform,
      additions,
      store,
      apply: (fixed) => applied.push(fixed),
      read,
      readAsync,
    });
    const beforeBackground = [...applied];
    const pathChanged = await fixing;
    return { beforeBackground, applied, pathChanged };
  }

  beforeEach(() => {
    read.mockClear();
    readAsync.mockClear();
  });

  it('keeps the PATH of a terminal launch, or one that opts out, as given, ahead of the additions', async () => {
    for (const marker of [{ TERM: 'xterm-256color' }, { DASH_SKIP_SHELL_ENV: '1' }]) {
      const env = { ...marker, PATH: '/stubs:/usr/bin' };
      expect((await fix(env, 'darwin', ['/usr/local/bin'])).applied).toEqual([
        { PATH: '/stubs:/usr/bin:/usr/local/bin' },
      ]);
    }
    expect(read).not.toHaveBeenCalled();
    expect(readAsync).not.toHaveBeenCalled();
  });

  it("puts a first GUI launch's login-shell PATH first before returning, takes its VISUAL, and stores it", async () => {
    // The AppImage's AppRun is bash, so a Linux GUI launch has SHLVL.
    const env = { PATH: '/usr/bin:/bin', SHLVL: '0' };
    const store = memoryStore(null);
    const { beforeBackground } = await fix(env, 'darwin', ['/usr/local/bin'], store);
    expect(beforeBackground).toEqual([
      { PATH: '/opt/homebrew/bin:/usr/bin:/bin:/usr/local/bin', VISUAL: 'code --wait' },
    ]);
    expect(store.save).toHaveBeenCalledWith(shell);
  });

  it("starts a later GUI launch on the stored read, then applies and stores the shell's fresh one", async () => {
    const env = { PATH: '/usr/bin' };
    const store = memoryStore({ PATH: '/old/bin' });
    const { beforeBackground, applied, pathChanged } = await fix(env, 'darwin', [], store);
    expect(read).not.toHaveBeenCalled();
    expect(pathChanged).toBe(true);
    expect(beforeBackground).toEqual([{ PATH: '/old/bin:/usr/bin' }]);
    expect(applied.at(-1)).toEqual({
      PATH: '/opt/homebrew/bin:/usr/bin',
      VISUAL: 'code --wait',
    });
    expect(store.save).toHaveBeenCalledWith(shell);
  });

  it('reads the shell from the environment as launched, not the stored PATH', async () => {
    const env = { PATH: '/usr/bin' };
    await fix(env, 'darwin', [], memoryStore({ PATH: '/old/bin' }));
    expect(readAsync).toHaveBeenCalledWith({ PATH: '/usr/bin' });
  });

  it("keeps the stored read when the shell can't be read, and a GUI launch's own VISUAL", async () => {
    readAsync.mockResolvedValueOnce(null as unknown as typeof shell);
    const store = memoryStore({ PATH: '/old/bin', VISUAL: 'vim' });
    const { applied } = await fix({ PATH: '/usr/bin', VISUAL: 'zed' }, 'linux', [], store);
    expect(applied).toEqual([{ PATH: '/old/bin:/usr/bin', VISUAL: 'zed' }]);
    expect(store.save).not.toHaveBeenCalled();
  });

  it("says PATH didn't change when the fresh read gives the stored PATH", async () => {
    const store = memoryStore({ PATH: shell.PATH });
    expect((await fix({ PATH: '/usr/bin' }, 'darwin', [], store)).pathChanged).toBe(false);
  });

  it('never reads a shell on Windows', async () => {
    expect((await fix({ PATH: 'C:\\bin' }, 'win32', ['C:\\npm'])).applied).toEqual([
      { PATH: 'C:\\bin;C:\\npm' },
    ]);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('setLaunchEnv', () => {
  it("sets PATH and VISUAL, and takes out a VISUAL the fresh read doesn't have", () => {
    const target: NodeJS.ProcessEnv = { PATH: '/old', VISUAL: 'vim', HOME: '/h' };
    setLaunchEnv(target)({ PATH: '/new' });
    expect(target).toEqual({ PATH: '/new', HOME: '/h' });
    setLaunchEnv(target)({ PATH: '/new', VISUAL: 'zed' });
    expect(target.VISUAL).toBe('zed');
  });
});

describe('shellEnvFile', () => {
  it('holds what it saved, and nothing when missing or unreadable', () => {
    const file = path.join(tmp, 'login-shell-env.json');
    const store = shellEnvFile(file);
    expect(store.load()).toBeNull();
    store.save({ PATH: '/a:/b', VISUAL: 'zed' });
    expect(shellEnvFile(file).load()).toEqual({ PATH: '/a:/b', VISUAL: 'zed' });
    fs.writeFileSync(file, '{not json');
    expect(store.load()).toBeNull();
  });
});
