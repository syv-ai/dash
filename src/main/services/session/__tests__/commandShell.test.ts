import { afterEach, describe, expect, it, vi } from 'vitest';
import { commandShell } from '../ptyShellConfig';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onPlatform = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  vi.unstubAllEnvs();
});

describe('commandShell', () => {
  it("runs the line in the user's login shell on POSIX", () => {
    onPlatform('darwin');
    vi.stubEnv('SHELL', '/bin/zsh');
    expect(commandShell('pnpm dev')).toEqual({
      file: '/bin/zsh',
      args: ['-lc', 'pnpm dev'],
      verbatim: false,
      ptyArgs: ['-lc', 'pnpm dev'],
    });
  });

  it('falls back to /bin/sh without $SHELL', () => {
    onPlatform('linux');
    vi.stubEnv('SHELL', '');
    expect(commandShell('make up').file).toBe('/bin/sh');
  });

  it('runs the line in cmd.exe on Windows, quoted whole and passed verbatim', () => {
    onPlatform('win32');
    vi.stubEnv('ComSpec', 'C:\\Windows\\system32\\cmd.exe');
    expect(commandShell('docker compose up -d && echo "up"')).toEqual({
      file: 'C:\\Windows\\system32\\cmd.exe',
      args: ['/d', '/s', '/c', '"docker compose up -d && echo "up""'],
      verbatim: true,
      ptyArgs: '/d /s /c "docker compose up -d && echo "up""',
    });
  });

  it('falls back to cmd.exe on PATH without ComSpec', () => {
    onPlatform('win32');
    vi.stubEnv('ComSpec', '');
    expect(commandShell('make').file).toBe('cmd.exe');
  });
});
