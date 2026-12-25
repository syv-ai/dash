// Not Electron's `fs`, as in keptScratch.ts.
import * as fs from 'original-fs';
import * as path from 'path';
import { sideBySide } from '@main/utils/sideBySide';
import { caught, caughtAs } from '@shared/caught';
import { pathIn } from '@shared/paths';
import { BESIDE, PARTIAL_NAME, partialName } from './scratchPartial';

/**
 * The links in a scratchpad as it moves. One that holds a full path into the
 * scratchpad has to be made again where that gets another path. On Windows
 * those are junctions (pnpm fills a `node_modules` with them): making one takes
 * no rights, where a symlink takes Developer Mode or admin rights.
 */

/** How many entries are looked at at once: the session waits for the folder they are in. */
const SIDE_BY_SIDE = 16;

/** Only Windows has these, and only such a path can be a junction's: not a share's, nor a relative one. */
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

const isFile = async (file: string): Promise<boolean> =>
  fs.promises.stat(file).then((stat) => stat.isFile(), caughtAs('scratchLinks.target', false));

const isThere = async (file: string): Promise<boolean> =>
  fs.promises.lstat(file).then(() => true, caughtAs('scratchLinks.lstat', false));

const realPath = async (dir: string): Promise<string | null> =>
  fs.promises.realpath(dir).catch(caughtAs('scratchLinks.realPath', null));

/** What `target` has after `folder`, as written, its separator first; null when it doesn't start with it. */
function restAfter(folder: string, target: string): string | null {
  const rest = target.slice(folder.length);
  const isAPart = rest === '' || rest[0] === '/' || rest[0] === path.sep;
  return isAPart && pathIn(folder, target.slice(0, folder.length)) === '' ? rest : null;
}

/**
 * `restAfter` the scratchpad `named`. `target` may spell the way there
 * differently (`/tmp` is `/private/tmp` on a Mac), and the job's folder is gone
 * by now: so what is above that is compared on disk.
 */
async function restInScratchpad(named: string, target: string): Promise<string | null> {
  const rest = restAfter(named, target);
  if (rest !== null || !path.isAbsolute(target)) return rest;
  const jobs = path.dirname(path.dirname(named));
  const own = named.slice(jobs.length);
  const at = target.indexOf(own);
  if (at <= 0) return null;
  const above = target.slice(0, at);
  const real = await realPath(above);
  return real !== null && real === (await realPath(jobs)) ? restAfter(above + own, target) : null;
}

/** The names in `rest` with its `..` worked out: `.` for the scratchpad itself, null when they climb out of it. */
function relOf(rest: string): string | null {
  const rel = path.join('.', rest, '.');
  return rel === '..' || rel.startsWith(`..${path.sep}`) ? null : rel;
}

/** Whether `rel` is `entry` or in it. Case doesn't count: on some disks it doesn't either. */
function isIn(entry: string, rel: string): boolean {
  const [e, r] = [entry, rel].map((name) => name.normalize('NFC').toLowerCase());
  return r === e || r!.startsWith(e + path.sep);
}

/** `rel` and each folder it is in, from the inside out. */
function* upFrom(rel: string): Generator<string> {
  for (let at = rel; at !== '.'; at = path.dirname(at)) yield at;
}

/** A link into the scratchpad by its full path. */
interface FoundLink {
  /** Where in the scratchpad it was found. */
  rel: string;
  /** What it held then. */
  written: string;
  /** What that has after the scratchpad's path, as written, and worked out. */
  rest: string;
  targetRel: string;
  /** What it holds now. */
  now: string;
}

/**
 * A scratchpad on the move, whose entries go one at a time, and its links. An
 * entry whose name the session has taken gets another, known only as it lands:
 * a link to it is aimed then, and until then opens nothing, never the session's
 * file. All paths taken here are relative to the scratchpad.
 */
export class ScratchMove {
  /** Where each entry went, or null where it couldn't and stays. */
  private readonly landings = new Map<string, string | null>();
  private readonly links: FoundLink[] = [];
  private readonly forEach = sideBySide(SIDE_BY_SIDE);

  constructor(
    /** The path its links know it by: a job's folder, and in it the scratchpad's. */
    private readonly named: string,
    /** Where the entries are that haven't moved. */
    readonly held: string,
    /** The path its links are to know it by, where the entries that have moved into a job are. */
    private readonly next: string,
  ) {}

  /** Aims the links in an entry about to move, itself one or a folder. */
  async leaves(entry: fs.Dirent): Promise<void> {
    // On a share: no junction can lead there.
    if (this.named === this.next || this.named.startsWith('\\\\')) return;
    await this.lookThrough(entry.name, entry);
  }

  /** `rel` is in the job, as `as` there. */
  landed(rel: string, as: string): Promise<void> {
    return this.settle(rel, as);
  }

  /** `rel` couldn't be moved: it waits for another start, maybe another job's. */
  stays(rel: string): Promise<void> {
    return this.settle(rel, null);
  }

  /** Whether a link to `target` is to a file, moved already or not: no junction can lead to one. */
  async isToFile(target: string): Promise<boolean> {
    const rest = restAfter(this.next, target) ?? (await restInScratchpad(this.named, target));
    return (rest !== null && (await isFile(this.held + rest))) || (await isFile(target));
  }

  private async lookThrough(rel: string, entry: fs.Dirent): Promise<void> {
    const at = path.join(this.held, rel);
    try {
      if (entry.isDirectory()) {
        const children = await fs.promises.readdir(at, { withFileTypes: true });
        await this.forEach(children, (child) =>
          this.lookThrough(path.join(rel, child.name), child),
        );
      }
      if (!entry.isSymbolicLink()) return;
      // Left by a quit; what drops the others looks only where entries move.
      if (PARTIAL_NAME.test(entry.name)) return await fs.promises.unlink(at);
      const written = await fs.promises.readlink(at);
      const rest = await restInScratchpad(this.named, written);
      const targetRel = rest === null ? null : relOf(rest);
      if (rest === null || targetRel === null) return;
      const link = { rel, written, rest, targetRel, now: written };
      this.links.push(link);
      await this.aim(link);
    } catch (err) {
      caught('scratchLinks.lookThrough', err, `links in ${at} may lead to its old place`);
    }
  }

  private async settle(rel: string, as: string | null): Promise<void> {
    this.landings.set(rel, as);
    const touched = this.links.filter(
      (link) => isIn(rel, link.targetRel) || (as === null && isIn(rel, link.rel)),
    );
    await this.forEach(touched, (link) => this.aim(link));
  }

  /** Where `rel` is in the job; null when it stays, undefined when neither is known (yet). */
  private landingOf(rel: string): string | null | undefined {
    for (const at of upFrom(rel)) {
      const as = this.landings.get(at);
      if (as !== undefined) return as && path.join(as, path.relative(at, rel));
    }
    return undefined;
  }

  /** What `link` is to hold, by what is known now. */
  private async aimOf({ rel, written, rest, targetRel }: FoundLink): Promise<string> {
    const stays = this.landingOf(rel) === null;
    const landing = this.landingOf(targetRel);
    // One that stays is told to the next job by the path that one looks for.
    if (landing && landing !== targetRel) return path.join(stays ? this.named : this.next, landing);
    if (stays) return written;
    const aimed = this.next + rest;
    if (landing || targetRel === '.') return aimed;
    const isHeld = landing === null || (await isThere(path.join(this.held, targetRel)));
    if (isHeld) return (await isThere(path.join(this.next, targetRel))) ? written : aimed;
    // Gone before this start, or never there. One that got another name then is beside its old one.
    for (const at of upFrom(targetRel)) {
      if (await isThere(path.join(this.next, at + BESIDE))) return written;
    }
    return aimed;
  }

  /** Makes `link` again where it is to hold something else; refused, it is left as it is, alone. */
  private async aim(link: FoundLink): Promise<void> {
    const landing = this.landingOf(link.rel);
    const at = landing ? path.join(this.next, landing) : path.join(this.held, link.rel);
    try {
      const target = await this.aimOf(link);
      if (target === link.now) return;
      if (DRIVE_PATH.test(target) && (await this.isToFile(target))) return;
      // In the job, the session may have put something else there.
      if (landing && path.relative(link.now, await fs.promises.readlink(at)) !== '') return;
      await replaceLink(at, target);
      link.now = target;
    } catch (err) {
      caught('scratchLinks.repoint', err, `${at} may lead to the scratchpad's old place`);
    }
  }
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
      const target = await fs.promises.readlink(source);
      if (!DRIVE_PATH.test(target) || (await move.isToFile(target))) return true;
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
