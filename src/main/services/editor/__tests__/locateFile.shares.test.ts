import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';

// Windows' paths on every platform, and a disk that only notes where it was looked at: a real look
// at a share goes out on the network.
vi.mock('path', async (importOriginal) => {
  const { win32 } = await importOriginal<typeof import('path')>();
  return { ...win32, default: win32 };
});
const looked: string[] = [];
const resolved: string[] = [];
const MAPPED: Record<string, string> = { 'Z:\\app': '\\\\server\\share\\app' };
vi.mock('fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('fs')>();
  const promises = {
    ...fs.promises,
    stat: async (p: string) => (looked.push(p), { isFile: () => true, isDirectory: () => false }),
    realpath: async (p: string) => (resolved.push(p), MAPPED[p] ?? p),
  };
  return { ...fs, promises, default: { ...fs, promises } };
});

import { locateFile } from '../locateFile';

describe('locateFile on a Windows network share', () => {
  pinPlatform('win32');
  beforeEach(() => {
    looked.splice(0);
    resolved.splice(0);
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
    expect(looked).toEqual([]);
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

  it.each([
    ['src/a.ts', '\\\\other\\share', 'C:\\app'],
    ['src/a.ts', '//other/share', 'C:\\app'],
    ['src/a.ts', '\\\\other\\share', '\\\\server\\share\\app'],
    // The reported folder's own share is no reason to look on it.
    ['\\\\other\\share\\a.ts', '\\\\other\\share', 'C:\\app'],
  ])('refuses %s where a program reports %s, from %s, without a look there', async (...link) => {
    const [file, reported, from] = link;
    await expect(locateFile(file, [from], reported)).rejects.toThrow(/network share/);
    expect(looked).toEqual([]);
    expect(resolved).toEqual([from]);
  });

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
