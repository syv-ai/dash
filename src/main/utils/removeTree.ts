import { promises as fs, type Dirent, type Stats } from 'original-fs';
import * as path from 'path';
import { retryWhileHeld } from '@shared/whileHeld';

/** How many entries are deleted at once: with no more than libuv's four threads those stand idle between two. */
const SIDE_BY_SIDE = 64;

const SEPARATOR = Buffer.from(path.sep);

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException).code;

/** What a file operation answers, null when what it is on isn't there. */
async function ifThere<T>(operation: Promise<T>): Promise<T | null> {
  try {
    return await operation;
  } catch (err) {
    if (codeOf(err) !== 'ENOENT') throw err;
    return null;
  }
}

/**
 * Deletes a folder, by its full path, and all in it: a link of any kind goes,
 * what it leads to stays. Nothing there is fine. What the system refuses stays,
 * the rest goes, and the first refusal is thrown as it came, once nothing is
 * being deleted any more. (What Node leaves open: a folder another program
 * swaps for a link between two steps is followed.) The one way to delete a tree
 * that isn't Dash's own, as each other way fails on one:
 *
 * - Electron's own `fs` takes an `.asar` file for a folder, so its `rm` stops
 *   half way at any `node_modules` with Electron in it. `original-fs` is Node's.
 *   (`process.noAsar` would switch it off for everything else that runs meanwhile.)
 * - Node's `rm` answers a junction Windows won't delete (`EPERM`) by deleting
 *   what is in the folder it leads to.
 * - `rmSync` goes through a junction on Windows (a linked `node_modules`) and
 *   empties the folder it points to, and it refuses read-only files.
 */
export async function removeTree(dir: string): Promise<void> {
  // An empty path would mean the folder Dash runs in.
  if (!path.isAbsolute(dir)) throw new Error(`Not a full path to delete: "${dir}"`);
  let spare = SIDE_BY_SIDE;

  // Names stay bytes: Linux allows ones that aren't UTF-8, which a string can't hold.
  const removeChildren = async (folder: Buffer): Promise<void> => {
    // An `ENOENT` can be an entry's, where the file system gives no types and Node
    // asks for each: whether the folder itself is gone, the `rmdir` after this tells.
    const entries = await ifThere(fs.readdir(folder, { withFileTypes: true, encoding: 'buffer' }));
    const refusals: unknown[] = [];
    const underWay = new Set<Promise<void>>();
    for (const entry of entries ?? []) {
      const removed = removeEntry(Buffer.concat([folder, SEPARATOR, entry.name]), entry).catch(
        (err: unknown) => void refusals.push(err),
      );
      if (spare === 0) {
        await removed;
        continue;
      }
      spare--;
      underWay.add(removed);
      void removed.then(() => {
        spare++;
        underWay.delete(removed);
      });
    }
    await Promise.all(underWay);
    if (refusals.length > 0) throw refusals[0];
  };

  // Entered only once the system says it holds something: that is never so for a
  // junction, nor for a folder another volume is mounted on.
  const removeFolder = async (folder: Buffer): Promise<void> => {
    try {
      await ifThere(fs.rmdir(folder));
      return;
    } catch (err) {
      // Either says it isn't empty, by POSIX. `EPERM` doesn't.
      if (codeOf(err) !== 'ENOTEMPTY' && codeOf(err) !== 'EEXIST') throw err;
    }
    await removeChildren(folder);
    await ifThere(fs.rmdir(folder));
  };

  const removeEntry = async (target: Buffer, entry: Dirent<Buffer> | Stats): Promise<void> => {
    if (entry.isDirectory()) return removeFolder(target);
    try {
      await ifThere(fs.unlink(target));
    } catch (err) {
      if (codeOf(err) !== 'EPERM') throw err;
      // Windows lists a folder kept in OneDrive as a link, and refuses to unlink it.
      const stat = await ifThere(fs.lstat(target));
      if (stat === null) return;
      if (!stat.isDirectory()) throw err;
      await removeFolder(target);
    }
  };

  // Resolved: with a separator at its end, the path of a link means what it leads to.
  const root = Buffer.from(path.resolve(dir));
  const stat = await ifThere(fs.lstat(root));
  if (stat) await removeEntry(root, stat);
}

/**
 * `removeTree` for a tree something may still hold a moment longer: on Windows
 * a process that just ended, or a virus scanner.
 */
export function removeTreeOnceFree(dir: string): Promise<void> {
  return retryWhileHeld(() => removeTree(dir));
}
