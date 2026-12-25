import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';

// Windows' paths on every platform, and a disk that only notes where it was looked at: a real look
// at a share goes out on the network.
vi.mock('path', async (importOriginal) => {
  const { win32 } = await importOriginal<typeof import('path')>();
  return { ...win32, default: win32 };
});
/** Each path the disk was asked about, by any call. */
const asked: string[] = [];
let isThere = true;
const MAPPED: Record<string, string> = { 'Z:\\app': '\\\\server\\share\\app' };
vi.mock('fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('fs')>();
  const answers: Record<string, (p: string) => unknown> = {
    stat: () => {
      if (!isThere) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return { isFile: () => true, isDirectory: () => false };
    },
    realpath: (p) => MAPPED[p] ?? p,
  };
  const promises = new Proxy(fs.promises, {
    get: (_, call: string) => async (p: string) => {
      asked.push(p);
      if (!answers[call]) throw new Error(`the fake disk has no ${call}`);
      return answers[call](p);
    },
  });
  return { ...fs, promises, default: { ...fs, promises } };
});

import { locateFile } from '../locateFile';

describe('locateFile on a Windows network share', () => {
  pinPlatform('win32');
  beforeEach(() => {
    asked.splice(0);
    isThere = true;
  });

  it.each([
    ['\\\\other\\share\\a.ts', 'C:\\app'],
    ['//other/share/a.ts', 'C:\\app'],
    ['\\\\other\\share\\a.ts', '\\\\server\\share\\app'],
    // Behind a mark, the name that is left is the share's.
    ['@\\\\other\\share\\a.ts', 'C:\\app'],
    ['b/\\\\other\\share\\a.ts', 'C:\\app'],
  ])('refuses %s from %s without a look at any place', async (file, from) => {
    await expect(locateFile(file, [from])).rejects.toThrow(/network share/);
    expect(asked).toEqual([from]);
  });

  it.each([
    ['\\\\SERVER\\share\\a.ts', '\\\\server\\share\\app', '\\\\SERVER\\share\\a.ts'],
    ['\\\\server\\share\\a.ts', 'Z:\\app', '\\\\server\\share\\a.ts'],
    ['src/a.ts', '\\\\server\\share\\app', '\\\\server\\share\\app\\src\\a.ts'],
    ['\\\\wsl$\\Ubuntu\\a.ts', 'C:\\app', '\\\\wsl$\\Ubuntu\\a.ts'],
    ['\\\\wsl.localhost\\Ubuntu\\a.ts', '\\\\wsl$\\Ubuntu\\app', '\\\\wsl.localhost\\Ubuntu\\a.ts'],
  ])('finds %s from %s', async (file, from, path) => {
    expect(await locateFile(file, [from])).toEqual({ found: 'file', path });
  });

  // The reported folder's own share is no reason to look on it.
  it('refuses a path on the share a program reports, asking the disk nothing of it', async () => {
    const file = '\\\\other\\share\\a.ts';
    await expect(locateFile(file, ['C:\\app'], '\\\\other\\share')).rejects.toThrow(
      /network share/,
    );
    expect(asked).toEqual(['C:\\app']);
  });

  it.each([
    ['\\\\other\\share', 'C:\\app'],
    ['//other/share', 'C:\\app'],
    ['\\\\other\\share', '\\\\server\\share\\app'],
    ['\\\\other\\share', 'Z:\\app'],
  ])(
    "looks in the task's folder alone where a program reports %s, from %s, and asks the disk nothing of that share",
    async (reported, from) => {
      const path = `${from}\\src\\a.ts`;
      expect(await locateFile('src/a.ts', [from], reported)).toEqual({ found: 'file', path });
      isThere = false;
      expect(await locateFile('src/a.ts', [from], reported)).toEqual({ found: 'nothing' });
      expect(new Set(asked)).toEqual(new Set([from, path]));
    },
  );

  it.each([
    [
      'src/a.ts',
      '\\\\server\\share\\app\\pkg',
      'Z:\\app',
      '\\\\server\\share\\app\\pkg\\src\\a.ts',
    ],
    ['src/a.ts', 'C:/app/pkg', 'C:\\app', 'C:\\app\\pkg\\src\\a.ts'],
    ['C:\\x\\a.ts', '\\\\other\\share', 'C:\\app', 'C:\\x\\a.ts'],
  ])('finds %s where a program reports %s, from %s', async (file, reported, from, path) => {
    expect(await locateFile(file, [from], reported)).toEqual({ found: 'file', path });
  });
});

describe('locateFile on a path as Git Bash prints it', () => {
  const paths = [
    ['/c/x/a.ts', 'C:\\x\\a.ts', 'D:\\c\\x\\a.ts'],
    ['/cc/x/a.ts', 'D:\\cc\\x\\a.ts', 'D:\\cc\\x\\a.ts'],
  ] as const;

  describe('on Windows', () => {
    pinPlatform('win32');
    it.each(paths)('takes the drive %s starts with', async (file, path) => {
      expect(await locateFile(file, ['D:\\app'])).toEqual({ found: 'file', path });
    });
  });

  describe('elsewhere', () => {
    pinPlatform('linux');
    it.each(paths)('leaves %s as it is', async (file, _onWindows, path) => {
      expect(await locateFile(file, ['D:\\app'])).toEqual({ found: 'file', path });
    });
  });
});
