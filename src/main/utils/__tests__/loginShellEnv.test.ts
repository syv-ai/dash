import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loginShellEnv } from '../loginShellEnv';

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
  it("takes PATH, VISUAL and EDITOR from the profile's environment, past what it prints", () => {
    const shell = fakeShell(
      "echo 'PATH=/from/motd'\nexport PATH=/a:/b VISUAL='code --wait'\nunset EDITOR",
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
