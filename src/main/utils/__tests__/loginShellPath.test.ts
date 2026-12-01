import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loginShellPath } from '../loginShellPath';

let tmp: string;

/** A stand-in login shell: `body` is what it does when asked to run `env`. */
function fakeShell(body: string): string {
  const shell = path.join(tmp, 'shell');
  fs.writeFileSync(shell, `#!/bin/sh\n[ "$*" = "-i -l -c env" ] || exit 1\n${body}\n`, {
    mode: 0o755,
  });
  return shell;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'login-shell-path-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('loginShellPath', () => {
  it("reads PATH from the shell's env, past whatever its profile prints", () => {
    const shell = fakeShell("echo 'PATH=/from/motd'\necho 'HOME=/h'\necho 'PATH=/a:/b'");
    expect(loginShellPath(shell)).toBe('/a:/b');
  });

  it('is null without a shell, or when the shell fails or prints no PATH', () => {
    expect(loginShellPath(null)).toBeNull();
    expect(loginShellPath(path.join(tmp, 'missing'))).toBeNull();
    expect(loginShellPath(fakeShell('exit 3'))).toBeNull();
    expect(loginShellPath(fakeShell("echo 'HOME=/h'"))).toBeNull();
  });

  it('runs a real shell', () => {
    expect(loginShellPath('/bin/sh')).toEqual(expect.stringContaining('/'));
  });
});
