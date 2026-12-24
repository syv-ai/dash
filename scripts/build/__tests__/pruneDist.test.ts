import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pruneDist } from '../pruneDist.mjs';

let root: string;

const touch = (path: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), '');
};

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('pruneDist', () => {
  it('removes the output of a source that is gone, and the folders it leaves empty', () => {
    root = mkdtempSync(join(tmpdir(), 'prune-'));
    for (const source of [
      'src/shared/ipc/contracts/index.ts',
      'src/main/a.ts',
      'src/main/data.json',
    ])
      touch(source);
    for (const out of [
      'dist/shared/ipc/contract.js',
      'dist/shared/ipc/contract.js.map',
      'dist/shared/ipc/contracts/index.js',
      'dist/main/a.js',
      'dist/main/data.json',
      'dist/main/gone/old.js',
    ])
      touch(out);

    const removed = pruneDist(join(root, 'dist'), join(root, 'src'));

    expect(removed.sort()).toEqual([
      join('main', 'gone', 'old.js'),
      join('shared', 'ipc', 'contract.js'),
      join('shared', 'ipc', 'contract.js.map'),
    ]);
    expect(existsSync(join(root, 'dist/shared/ipc/contracts/index.js'))).toBe(true);
    expect(existsSync(join(root, 'dist/main/a.js'))).toBe(true);
    expect(existsSync(join(root, 'dist/main/data.json'))).toBe(true);
    expect(existsSync(join(root, 'dist/main/gone'))).toBe(false);
  });

  it('does nothing without an output folder', () => {
    root = mkdtempSync(join(tmpdir(), 'prune-'));
    expect(pruneDist(join(root, 'dist'), join(root, 'src'))).toEqual([]);
  });
});
