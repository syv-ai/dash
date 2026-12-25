// Not Electron's `fs`, as in keptScratch.ts.
import * as fs from 'original-fs';
import * as path from 'path';
import { sideBySide } from '@main/utils/sideBySide';
import { caught, caughtAs } from '@shared/caught';
import { pathIn } from '@shared/paths';
import { PARTIAL_NAME, partialName } from './scratchPartial';

/**
 * The links in a scratchpad as it moves. One that holds a full path into the
 * scratchpad has to be made again where that gets another path. On Windows
 * those are junctions (pnpm fills a `node_modules` with them): making one takes
 * no rights, where a symlink takes Developer Mode or admin rights.
 */

/** A scratchpad on the move, whose entries go one at a time. */
export interface ScratchMove {
  /** The path its links know it by: a job's folder, and in it the scratchpad's. */
  named: string;
  /** Where the entries are that haven't moved. */
  held: string;
  /** The path its links are to know it by, where the entries that have moved into a job are. */
  next: string;
}

/** How many entries are looked at at once: the session waits for the folder they are in. */
const SIDE_BY_SIDE = 16;

/** Only Windows has these, and only such a path can be a junction's: not a share's, nor a relative one. */
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

const isFile = async (file: string): Promise<boolean> =>
  fs.promises.stat(file).then((stat) => stat.isFile(), caughtAs('scratchLinks.target', false));

const realPath = async (dir: string): Promise<string | null> =>
  fs.promises.realpath(dir).catch(caughtAs('scratchLinks.realPath', null));

/**
 * `target` as a path in the scratchpad `named`, null outside it. It may spell
 * the way there differently (`/tmp` is `/private/tmp` on a Mac), and the job's
 * folder is gone by now: so what is above that is compared on disk.
 */
async function relInScratchpad(named: string, target: string): Promise<string | null> {
  const rel = pathIn(named, target);
  if (rel !== null || !path.isAbsolute(target)) return rel;
  const jobs = path.dirname(path.dirname(named));
  const own = named.slice(jobs.length);
  const at = target.indexOf(own);
  if (at <= 0) return null;
  const above = target.slice(0, at);
  const real = await realPath(above);
  return real !== null && real === (await realPath(jobs)) ? pathIn(above + own, target) : null;
}

/** Where a link to `target` is to lead, and whether that is a file, which no junction can lead to. */
async function leadsTo(
  target: string,
  { named, held, next }: ScratchMove,
): Promise<{ target: string; isToFile: boolean }> {
  const rel = (await relInScratchpad(named, target)) ?? pathIn(next, target);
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

/** Puts a link to `target` in place of the one at `at`, which stays when that is refused. */
async function replaceLink(at: string, target: string): Promise<void> {
  const made = partialName(at);
  await fs.promises.symlink(target, made, 'junction');
  try {
    try {
      await fs.promises.rename(made, at);
    } catch {
      // Windows renames nothing over a junction.
      await fs.promises.unlink(at);
      await fs.promises.rename(made, at);
    }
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
 * Makes each link in `entry`, at `at` and about to move, that holds a full path
 * into the scratchpad's old place lead to the same in its next one. One that
 * can't be made again is left as it is, alone.
 */
export async function repointLinks(at: string, entry: fs.Dirent, move: ScratchMove): Promise<void> {
  // On a share: no junction can lead there.
  if (move.named === move.next || move.named.startsWith('\\\\')) return;
  const forEach = sideBySide(SIDE_BY_SIDE);
  const repoint = async (at: string, entry: fs.Dirent): Promise<void> => {
    try {
      if (entry.isDirectory()) {
        const children = await fs.promises.readdir(at, { withFileTypes: true });
        await forEach(children, (child) => repoint(path.join(at, child.name), child));
      }
      if (!entry.isSymbolicLink()) return;
      // Left by a quit; what drops the others looks only where entries move.
      if (PARTIAL_NAME.test(entry.name)) return await fs.promises.unlink(at);
      const written = await fs.promises.readlink(at);
      if ((await relInScratchpad(move.named, written)) === null) return;
      const { target, isToFile } = await leadsTo(written, move);
      if (isToFile && DRIVE_PATH.test(target)) return;
      await replaceLink(at, target);
    } catch (err) {
      caught('scratchLinks.repoint', err, `${at} may lead to the scratchpad's old place`);
    }
  };
  await repoint(at, entry);
}
