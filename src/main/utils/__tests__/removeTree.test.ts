import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'child_process';
import { once } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeTreeOnceFree } from '../removeTree';

let root: string;
/** Two folders down in `root`. */
let deep: string;
let release: () => Promise<void>;

/** Keeps `dir` from being deleted, as something in use does; resolves to what lets it go. */
async function hold(dir: string): Promise<() => Promise<void>> {
  if (process.platform === 'win32') {
    // A process's working folder can't go before the process does.
    const child = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1e6)'], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    await once(child.stdout, 'data');
    return async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const gone = once(child, 'exit');
      child.kill();
      await gone;
    };
  }
  // macOS lets a file in use go; an immutable one answers as Windows does for it (EPERM).
  const file = path.join(dir, 'held');
  fs.writeFileSync(file, '');
  execFileSync('/usr/bin/chflags', ['uchg', file]);
  return async () => {
    if (fs.existsSync(file)) execFileSync('/usr/bin/chflags', ['nouchg', file]);
  };
}

// On Linux a file in use can be deleted, and only root can make one immutable.
describe.skipIf(process.platform === 'linux')('removeTreeOnceFree', () => {
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-remove-tree-'));
    deep = path.join(root, 'a', 'b');
    fs.mkdirSync(deep, { recursive: true });
    release = await hold(deep);
  });
  afterEach(async () => {
    await release();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('gives up on a tree held for good, however deep in it', { timeout: 15_000 }, async () => {
    await expect(removeTreeOnceFree(root)).rejects.toThrow(/EPERM|EBUSY|ENOTEMPTY/);
    expect(fs.existsSync(deep)).toBe(true);
  });

  it('deletes one that is let go meanwhile', { timeout: 15_000 }, async () => {
    const removed = removeTreeOnceFree(root);
    setTimeout(() => void release(), 300);
    await removed;
    expect(fs.existsSync(root)).toBe(false);
  });
});
