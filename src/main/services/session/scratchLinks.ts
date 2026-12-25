// Not Electron's `fs`, as in keptScratch.ts.
import * as fs from 'original-fs';
import * as path from 'path';
import { caught, caughtAs } from '@shared/caught';
import { pathIn } from '@shared/paths';
import { PARTIAL_NAME, partialName } from './scratchPartial';

/**
 * The junctions in a scratchpad (pnpm fills a `node_modules` with them on
 * Windows) as it moves. Making one takes no rights, where a symlink takes
 * Developer Mode or admin rights; and it holds a full path, so one that leads
 * into the scratchpad has to be made again where that gets another path.
 */

/** A scratchpad on the move, whose entries go one at a time. */
export interface ScratchMove {
  /** The path its links know it by. */
  named: string;
  /** Where the entries are that haven't moved. */
  held: string;
  /** The path its links are to know it by, where the entries that have moved into a job are. */
  next: string;
}

/** Only Windows has these, and only such a path can be a junction's: not a share's, nor a relative one. */
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

const isFile = async (file: string): Promise<boolean> =>
  fs.promises.stat(file).then((stat) => stat.isFile(), caughtAs('scratchLinks.target', false));

/** Where a link to `target` is to lead, and whether that is a file, which no junction can lead to. */
async function leadsTo(
  target: string,
  { named, held, next }: ScratchMove,
): Promise<{ target: string; isToFile: boolean }> {
  const rel = pathIn(named, target) ?? pathIn(next, target);
  if (rel === null) return { target, isToFile: await isFile(target) };
  const moved = path.join(next, rel);
  return { target: moved, isToFile: (await isFile(path.join(held, rel))) || (await isFile(moved)) };
}

/**
 * `cp` of a tree, its links as they are. Junctions are made here: Node's `cp`
 * makes a symlink of each. Node can't tell one from a symlink to a full path of
 * a folder, which so becomes a junction too, and leads to the same place.
 */
export async function copyTree(from: string, to: string, move: ScratchMove): Promise<void> {
  const junctions: { target: string; at: string }[] = [];
  const isForCp = async (source: string, at: string): Promise<boolean> => {
    const stat = await fs.promises.lstat(source);
    if (stat.isSymbolicLink()) {
      const written = await fs.promises.readlink(source);
      if (!DRIVE_PATH.test(written)) return true;
      const { target, isToFile } = await leadsTo(written, move);
      if (isToFile) return true;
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

/** Puts a junction to `target` in place of the one at `at`, which stays when that is refused. */
async function replaceJunction(at: string, target: string): Promise<void> {
  const made = partialName(at);
  await fs.promises.symlink(target, made, 'junction');
  try {
    // Windows renames nothing over a junction.
    await fs.promises.unlink(at);
    await fs.promises.rename(made, at);
  } catch (err) {
    await fs.promises
      .unlink(made)
      .catch((error: unknown) => caught('scratchLinks.dropMade', error));
    try {
      await fs.promises.symlink(target, at, 'junction');
    } catch {
      // Refused in its turn where the old one is still there.
      throw err;
    }
  }
}

/**
 * Makes each junction in `entry`, at `at` and about to move, that leads into the
 * scratchpad's old path lead to the same place in its next one. One that can't
 * be made again is left as it is, alone.
 */
export async function repointJunctions(
  at: string,
  entry: fs.Dirent,
  move: ScratchMove,
): Promise<void> {
  if (move.named === move.next || !DRIVE_PATH.test(move.named)) return;
  try {
    if (entry.isDirectory()) {
      for (const child of await fs.promises.readdir(at, { withFileTypes: true })) {
        await repointJunctions(path.join(at, child.name), child, move);
      }
    }
    if (!entry.isSymbolicLink()) return;
    // Left by a quit; what drops the others looks only where entries move.
    if (PARTIAL_NAME.test(entry.name)) return await fs.promises.unlink(at);
    const written = await fs.promises.readlink(at);
    if (pathIn(move.named, written) === null) return;
    const { target, isToFile } = await leadsTo(written, move);
    if (!isToFile) await replaceJunction(at, target);
  } catch (err) {
    caught('scratchLinks.repoint', err, `${at} may lead to the scratchpad's old place`);
  }
}
