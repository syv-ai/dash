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
    expect(commandShell('pnpm dev')).toEqual({ file: '/bin/zsh', args: ['-lc', 'pnpm dev'] });
  });

  it('falls back to /bin/sh without $SHELL', () => {
    onPlatform('linux');
    vi.stubEnv('SHELL', '');
    expect(commandShell('make up').file).toBe('/bin/sh');
  });

  it('runs the line in PowerShell on Windows', () => {
    onPlatform('win32');
    expect(commandShell('docker compose up')).toEqual({
      file: 'powershell.exe',
      args: ['-NoLogo', '-NoProfile', '-Command', 'docker compose up'],
    });
  });
});
