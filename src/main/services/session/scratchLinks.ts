// Not Electron's `fs`, as in keptScratch.ts.
import * as fs from 'original-fs';
import * as path from 'path';
import { pathIn } from '@shared/paths';

/**
 * The junctions in a scratchpad (pnpm fills a `node_modules` with them on
 * Windows) as it moves. Making one takes no rights, where a symlink takes
 * Developer Mode or admin rights; and it holds a full path, so one that leads
 * into the scratchpad has to be made again where that gets another path.
 */

/** Only Windows has these, and only such a path can be a junction's: not a share's, nor a relative one. */
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

const isFile = async (file: string): Promise<boolean> =>
  fs.promises.stat(file).then(
    (stat) => stat.isFile(),
    () => false,
  );

/**
 * `cp` of a tree, its links as they are. Junctions are made here: Node's `cp`
 * makes a symlink of each. Node can't tell one from a symlink to a full path of
 * a folder, which so becomes a junction too, and leads to the same place.
 */
export async function copyTree(from: string, to: string): Promise<void> {
  const junctions: { target: string; at: string }[] = [];
  const isForCp = async (source: string, at: string): Promise<boolean> => {
    const stat = await fs.promises.lstat(source);
    if (stat.isSymbolicLink()) {
      const target = await fs.promises.readlink(source);
      if (!DRIVE_PATH.test(target) || (await isFile(target))) return true;
      junctions.push({ target, at });
      return false;
    }
    // Sockets and pipes can't be copied, and are nothing without their process.
    return stat.isFile() || stat.isDirectory();
  };
  await fs.promises.cp(from, to, {
    recursive: true,
    preserveTimestamps: true,
    verbatimSymlinks: true,
    filter: isForCp,
  });
  for (const { target, at } of junctions) await fs.promises.symlink(target, at, 'junction');
}

/**
 * Makes each junction in `dir` that leads into `from`, where the tree was, lead
 * to the same place in `to`, where it goes next. One that can't be made again
 * is left out of it, alone.
 */
export async function repointJunctions(dir: string, from: string, to: string): Promise<void> {
  if (!DRIVE_PATH.test(from)) return;
  const inFolder = async (folder: string): Promise<void> => {
    for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
      const at = path.join(folder, entry.name);
      try {
        if (entry.isDirectory()) await inFolder(at);
        if (!entry.isSymbolicLink()) continue;
        const rel = pathIn(from, await fs.promises.readlink(at));
        // Its target is in `dir` until the tree has moved on.
        if (rel === null || (await isFile(path.join(dir, rel)))) continue;
        await fs.promises.unlink(at);
        await fs.promises.symlink(path.join(to, rel), at, 'junction');
      } catch (err) {
        console.warn(`[scratchLinks] ${at} may lead to the scratchpad's old place:`, err);
      }
    }
  };
  await inFolder(dir);
}
