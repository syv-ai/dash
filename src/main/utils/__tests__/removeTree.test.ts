import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn } from 'child_process';
import { once } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { removeTree, removeTreeOnceFree } from '../removeTree';

/** What the system answers, by an entry's name, when asked to delete it. */
const refused = vi.hoisted(() => new Map<string, string>());
/** Names of folders Windows would list as links, as it does one kept in OneDrive. */
const listedAsLinks = vi.hoisted(() => new Set<string>());
/** Names of folders on a file system that says `EEXIST` of one that isn't empty. */
const sayingExists = vi.hoisted(() => new Set<string>());
/** Names of folders whose listing fails on an entry that vanished under it. */
const losingEntries = vi.hoisted(() => new Set<string>());

vi.mock('original-fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('original-fs')>();
  const unlessRefused =
    (remove: (target: fs.PathLike) => Promise<void>) => async (target: fs.PathLike) => {
      const code = refused.get(path.basename(String(target)));
      if (code) throw Object.assign(new Error(`${code}: refused`), { code });
      await remove(target);
    };
  const promises = {
    ...real.promises,
    rmdir: unlessRefused(async (target) => {
      try {
        await real.promises.rmdir(target);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw err;
        const code = sayingExists.has(path.basename(String(target))) ? 'EEXIST' : 'ENOTEMPTY';
        throw Object.assign(new Error(code), { code });
      }
    }),
    unlink: unlessRefused(async (target) => {
      // Linux says EISDIR.
      if (listedAsLinks.has(path.basename(String(target))))
        throw Object.assign(new Error('EPERM: a folder'), { code: 'EPERM' });
      await real.promises.unlink(target);
    }),
    readdir: async (...args: Parameters<typeof real.promises.readdir>) => {
      if (losingEntries.has(path.basename(String(args[0]))))
        throw Object.assign(new Error('ENOENT: an entry'), { code: 'ENOENT' });
      const entries = (await real.promises.readdir(...args)) as unknown as fs.Dirent[];
      for (const entry of entries) {
        if (!listedAsLinks.has(String(entry.name))) continue;
        Object.assign(entry, { isDirectory: () => false, isSymbolicLink: () => true });
      }
      return entries;
    },
  };
  return { ...real, promises, default: { ...real, promises } };
});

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

describe('removeTree', () => {
  let tree: string;
  let outside: string;
  let precious: string;

  /** A link to the folder `outside`, a junction on Windows. */
  function linkOut(at: string): void {
    fs.symlinkSync(outside, at, 'junction');
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-remove-tree-'));
    tree = path.join(root, 'tree');
    outside = path.join(root, 'outside');
    precious = path.join(outside, 'sub', 'precious');
    fs.mkdirSync(path.join(tree, 'a', 'b'), { recursive: true });
    fs.mkdirSync(path.dirname(precious), { recursive: true });
    fs.writeFileSync(precious, 'mine');
  });
  afterEach(async () => {
    refused.clear();
    listedAsLinks.clear();
    losingEntries.clear();
    sayingExists.clear();
    await removeDir(root);
  });

  it('deletes the links to a folder outside, and nothing in that folder', async () => {
    linkOut(path.join(tree, 'link'));
    linkOut(path.join(tree, 'a', 'b', 'link'));
    await removeTree(tree);
    expect(fs.existsSync(tree)).toBe(false);
    expect(fs.readFileSync(precious, 'utf8')).toBe('mine');
  });

  it.each(['', path.sep])('deletes only the link when given one (ending in "%s")', async (end) => {
    const link = path.join(root, 'link');
    linkOut(link);
    await removeTree(link + end);
    expect(fs.existsSync(link)).toBe(false);
    expect(fs.readFileSync(precious, 'utf8')).toBe('mine');
  });

  it('leaves a link the system refuses to delete, and what it leads to, but no more', async () => {
    const link = path.join(tree, 'a', 'refused');
    linkOut(link);
    fs.writeFileSync(path.join(tree, 'a', 'z'), '');
    refused.set('refused', 'EPERM');
    await expect(removeTree(tree)).rejects.toMatchObject({ code: 'EPERM' });
    expect(fs.readFileSync(precious, 'utf8')).toBe('mine');
    expect(fs.readdirSync(path.join(tree, 'a'))).toEqual(['refused']);
  });

  it('deletes nothing in a folder that is refused for another reason than holding something', async () => {
    fs.writeFileSync(path.join(tree, 'a', 'on another volume'), '');
    refused.set('a', 'EBUSY');
    await expect(removeTree(tree)).rejects.toMatchObject({ code: 'EBUSY' });
    expect(fs.readdirSync(path.join(tree, 'a')).sort()).toEqual(['b', 'on another volume']);
  });

  it('deletes a folder said to hold something by the other code POSIX has for it', async () => {
    sayingExists.add('a');
    await removeTree(tree);
    expect(fs.existsSync(tree)).toBe(false);
  });

  it('deletes a folder of its own that is listed as a link', async () => {
    fs.writeFileSync(path.join(tree, 'a', 'b', 'file'), '');
    listedAsLinks.add('a');
    await removeTree(tree);
    expect(fs.existsSync(tree)).toBe(false);
  });

  it('deletes read-only files and .asar files, more than it takes at once', async () => {
    for (let n = 0; n < 100; n++) {
      fs.mkdirSync(path.join(tree, `${n}`, 'deep'), { recursive: true });
      fs.writeFileSync(path.join(tree, `${n}`, 'deep', 'read-only'), '', { mode: 0o444 });
      fs.writeFileSync(path.join(tree, `${n}`, 'app.asar'), 'no archive');
    }
    await removeTree(tree);
    expect(fs.existsSync(tree)).toBe(false);
  });

  it.each(['', '.', 'a'])('refuses "%s", no full path, and deletes nothing', async (dir) => {
    const cwd = process.cwd();
    process.chdir(tree);
    try {
      await expect(removeTree(dir)).rejects.toThrow('full path');
    } finally {
      process.chdir(cwd);
    }
    expect(fs.existsSync(path.join(tree, 'a', 'b'))).toBe(true);
  });

  it('says so when a folder stays because an entry vanished as it was listed', async () => {
    losingEntries.add('tree');
    await expect(removeTree(tree)).rejects.toMatchObject({ code: 'ENOTEMPTY' });
  });

  it('is fine with nothing there', async () => {
    await expect(removeTree(path.join(root, 'nothing', 'here'))).resolves.toBeUndefined();
  });
});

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
