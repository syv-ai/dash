import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { writeFileAtomic, writeFileAtomicAsync } from '../atomicWrite';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-atomic-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

type Write = (file: string, data: string, opts?: { mode?: number }) => Promise<void>;
const writers: Array<[string, Write]> = [
  ['writeFileAtomic', async (...args) => writeFileAtomic(...args)],
  ['writeFileAtomicAsync', writeFileAtomicAsync],
];

describe.each(writers)('%s', (_name, write) => {
  it('replaces the file and leaves no tmp file behind', async () => {
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, 'old');
    await write(file, 'new');
    expect(fs.readFileSync(file, 'utf8')).toBe('new');
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });

  it.skipIf(windowsLacks('file modes'))('applies the mode despite the umask', async () => {
    const file = path.join(dir, 'run');
    const prev = process.umask(0o077);
    try {
      await write(file, '#!/bin/sh\n', { mode: 0o755 });
    } finally {
      process.umask(prev);
    }
    expect(fs.statSync(file).mode & 0o777).toBe(0o755);
  });

  it('cleans up the tmp file when the rename fails', async () => {
    const target = path.join(dir, 'taken');
    fs.mkdirSync(path.join(target, 'child'), { recursive: true });
    await expect(write(target, 'x')).rejects.toThrow();
    expect(fs.readdirSync(dir)).toEqual(['taken']);
  });
});
