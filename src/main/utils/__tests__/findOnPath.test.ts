import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findOnPath } from '../findOnPath';

vi.mock('fs', async (original) => ({ ...(await original<typeof import('fs')>()) }));

let tmp: string;

const write = (file: string, mode: number): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\n', { mode });
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'find-on-path-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('findOnPath', () => {
  it.skipIf(windowsLacks('file modes'))(
    'finds the first executable file, skipping empty entries, folders and plain files',
    () => {
      const plain = path.join(tmp, 'plain');
      const folder = path.join(tmp, 'folder');
      const bin = path.join(tmp, 'bin');
      write(path.join(plain, 'tool'), 0o644);
      fs.mkdirSync(path.join(folder, 'tool'), { recursive: true });
      write(path.join(bin, 'tool'), 0o755);
      const pathEnv = ['', path.join(tmp, 'nope'), plain, folder, bin].join(':');
      expect(findOnPath('tool', pathEnv, 'linux')).toBe(path.join(bin, 'tool'));
      expect(findOnPath('other', pathEnv, 'linux')).toBeNull();
    },
  );

  it('goes past a program it may not ask about, as a Windows app alias is', () => {
    write(path.join(tmp, 'a', 'code.exe'), 0o755);
    write(path.join(tmp, 'b', 'code.exe'), 0o755);
    const real = fs.statSync;
    const stat = vi.spyOn(fs, 'statSync').mockImplementation(((file: string, options: never) => {
      if (file === path.join(tmp, 'a', 'code.exe')) {
        throw Object.assign(new Error('EACCES: permission denied, stat'), { code: 'EACCES' });
      }
      return real(file, options);
    }) as typeof fs.statSync);
    const pathEnv = `${path.join(tmp, 'a')};${path.join(tmp, 'b')}`;
    expect(findOnPath('code', pathEnv, 'win32')).toBe(path.join(tmp, 'b', 'code.exe'));
    expect(stat).toHaveBeenCalled();
    stat.mockRestore();
  });

  it('looks for the .exe, then the .cmd shim, on Windows', () => {
    write(path.join(tmp, 'a', 'code.cmd'), 0o755);
    write(path.join(tmp, 'b', 'code.exe'), 0o755);
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    expect(findOnPath('code', `${a};${b}`, 'win32')).toBe(path.join(a, 'code.cmd'));
    expect(findOnPath('code', `${b};${a}`, 'win32')).toBe(path.join(b, 'code.exe'));
  });
});
