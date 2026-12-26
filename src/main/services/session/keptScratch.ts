// Not Electron's `fs`: that takes an `.asar` file (any checkout with Electron installed has one)
// for a folder, and can't copy it.
import * as fs from 'original-fs';
import * as os from 'os';
import * as path from 'path';
import { getSystemErrorMap } from 'util';
import { app } from 'electron';
import { accountsService, jobScratchDir, type ClaudeJob } from '@main/services/claude';
import { telemetryService } from '@main/services/telemetry';
import { IpcError } from '@main/utils/errors';
import { removeTree } from '@main/utils/removeTree';
import { createTurns } from '@main/utils/turns';
import { caught, caughtAs } from '@shared/caught';
import { tildePath } from '@shared/paths';
import { retryWhileHeld } from '@shared/whileHeld';
import { copyTree, ScratchMove } from './scratchLinks';
import { BESIDE, PARTIAL_NAME, partialName } from './scratchPartial';

/**
 * A task's scratch files between two jobs. `claude rm` deletes a job's scratch
 * folder with the job, and Claude Code has no setting to keep it elsewhere, so
 * Dash sets the files aside before it removes a job and puts them in the job
 * that follows. They stay aside, over a quit too, until a job has them.
 *
 * What is done with one task's files goes one after the other (`inTurn`), so
 * nobody has to wait for a give-back: whatever comes next does.
 */

/** Why a file operation failed, without the paths Node's message adds. */
export function reasonOf(cause: unknown): string {
  const [, text] = getSystemErrorMap().get((cause as NodeJS.ErrnoException).errno ?? 0) ?? [];
  const reason = text ?? (cause instanceof Error ? cause.message : String(cause));
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}

/** A job's scratch files couldn't be taken out: they are still in its folder. */
export class ScratchNotKeptError extends IpcError {
  constructor(scratch: string, cause: unknown) {
    // The reason first, and short: a toast cuts it after three lines.
    super(
      `${reasonOf(cause)} while setting aside the scratchpad ${tildePath(scratch, os.homedir())}`,
      'UNAVAILABLE',
      { cause },
    );
    this.name = 'ScratchNotKeptError';
  }
}

/** By task. */
const inTurn = createTurns();

/** `<userData>/scratchpads/<taskId>`: one folder in it per job the files were taken from. */
function keptDir(taskId: string): string {
  return path.join(app.getPath('userData'), 'scratchpads', taskId);
}

/** `<ms>-<jobId>.<account>`, so the newest sorts last; from before there were accounts, without that one. */
const KEPT_NAME = /^\d+-([\w-]+)(?:\.([\w-]+))?$/;

const keptName = ({ home, id }: ClaudeJob): string => `${Date.now()}-${id}.${home.id}`;

/** The scratch folder the files of `name` came from, which their links name; `now` is the task's job. */
function cameFrom(name: string, now: ClaudeJob): string | null {
  const [, jobId = '', account] = KEPT_NAME.exec(name) ?? [];
  const home = account === undefined ? now.home : accountsService.home(account);
  return home ? jobScratchDir(home, jobId) : null;
}

function codeOf(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

const isRefused = (err: unknown) => codeOf(err) === 'EACCES' || codeOf(err) === 'EPERM';

/** `readdir`, with nothing in a folder that isn't there. */
async function entriesOf(dir: string): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return [];
    throw err;
  }
}

async function statOf(file: string): Promise<fs.Stats | null> {
  return fs.promises.lstat(file).catch(caughtAs('keptScratch.stat', null));
}

/** Let the owner change what `dir` holds; returns the mode it had. */
async function makeWritable(dir: string): Promise<number> {
  const mode = (await fs.promises.lstat(dir)).mode & 0o7777;
  if ((mode & 0o700) !== 0o700) await fs.promises.chmod(dir, mode | 0o700);
  return mode;
}

async function makeTreeWritable(dir: string): Promise<void> {
  try {
    await makeWritable(dir);
  } catch (err) {
    // Deleted meanwhile, by a process still at work in there.
    if (codeOf(err) === 'ENOENT') return;
    throw err;
  }
  for (const entry of await entriesOf(dir)) {
    if (entry.isDirectory()) await makeTreeWritable(path.join(dir, entry.name));
  }
}

/**
 * Delete `target`, a tree with read-only folders in it too (Go's module cache
 * makes them). Doesn't wait for one in use: a process still at work in an old
 * scratchpad would lose all it writes there meanwhile.
 */
async function removeLockedTree(target: string): Promise<void> {
  try {
    await removeTree(target);
  } catch (err) {
    if (!isRefused(err) || !(await statOf(target))?.isDirectory()) throw err;
    await makeTreeWritable(target);
    await removeTree(target);
  }
}

/** Delete a folder whose files have moved on; it stays while something in it still waits. */
async function removeIfEmpty(dir: string): Promise<void> {
  try {
    await fs.promises.rmdir(dir);
  } catch (err) {
    if (codeOf(err) !== 'ENOTEMPTY') caught('keptScratch.removeEmpty', err);
  }
}

/** Delete the partials in `dir`; best effort, they hold nobody up. */
async function dropPartials(dir: string): Promise<void> {
  for (const { name } of await entriesOf(dir)) {
    if (PARTIAL_NAME.test(name))
      await removeLockedTree(path.join(dir, name)).catch((err: unknown) =>
        caught('keptScratch.dropPartial', err),
      );
  }
}

/** `file`, or a free name beside it for the older of two files with one name. */
async function freeName(file: string): Promise<string> {
  for (let n = 0; ; n++) {
    const name = n === 0 ? file : `${file}${BESIDE}${n > 1 ? `-${n}` : ''}`;
    if (!(await statOf(name))) return name;
  }
}

/** Rename `from` to `file`, or beside it, and answer which: a rename replaces, so the look comes right before it. */
async function renameTo(from: string, file: string): Promise<string> {
  try {
    const to = await freeName(file);
    await fs.promises.rename(from, to);
    return to;
  } catch (err) {
    if (!isRefused(err) || !(await statOf(from))?.isDirectory()) throw err;
  }
  // A folder's own `..` changes as it moves, so a read-only one refuses to.
  const mode = await makeWritable(from);
  let at = from;
  try {
    const to = await freeName(file);
    await fs.promises.rename(from, to);
    at = to;
  } finally {
    await fs.promises.chmod(at, mode);
  }
  return at;
}

/** Move `from` to `file`, or beside it when that name is taken, and answer which: whole or not at all. */
async function move(from: string, file: string, links: ScratchMove): Promise<string> {
  try {
    return await renameTo(from, file);
  } catch (err) {
    if (codeOf(err) === 'ENOENT') throw err;
  }
  // Another volume, or something in it is open, which Windows won't move but does read.
  const partial = partialName(file);
  let to: string;
  try {
    await copyTree(from, partial, links);
    to = await renameTo(partial, file);
  } catch (err) {
    await removeLockedTree(partial).catch((err: unknown) => caught('keptScratch.dropCopy', err));
    throw err;
  }
  // Renamed first: a source that can't be deleted (another user's folder, which
  // a container leaves) would be copied again at every start.
  const done = partialName(from);
  const left = await fs.promises.rename(from, done).then(
    () => done,
    (err: unknown) => {
      // Refused, it is deleted in place, which reports for itself.
      if (!isRefused(err)) caught('keptScratch.renameSource', err);
      return from;
    },
  );
  await removeLockedTree(left).catch((err: unknown) => caught('keptScratch.dropSource', err));
  return to;
}

/** Whether entries can be moved in and out of `dir`, made writable for it: not in another user's. */
async function canChange(dir: string): Promise<boolean> {
  try {
    const mode = await makeWritable(dir);
    try {
      await fs.promises.access(dir, fs.constants.W_OK);
    } finally {
      await fs.promises.chmod(dir, mode);
    }
    return true;
  } catch (err) {
    caught('keptScratch.canChange', err);
    return false;
  }
}

/**
 * Move what `from` holds into `into`; what is there already keeps its name, and
 * an entry that can't be moved stays, alone. Files go first: a session sent
 * straight to one must not wait for a checkout beside it.
 */
async function mergeInto(from: string, into: string, links: ScratchMove): Promise<void> {
  await makeWritable(from);
  const mode = await makeWritable(into);
  try {
    await dropPartials(from);
    await dropPartials(into);
    const entries = await entriesOf(from);
    const [files, others] = [true, false].map((is) => entries.filter((e) => e.isFile() === is));
    for (const entry of [...files!, ...others!]) {
      // Still here when it can't be deleted.
      if (PARTIAL_NAME.test(entry.name)) continue;
      const source = path.join(from, entry.name);
      const target = path.join(into, entry.name);
      const rel = path.relative(links.held, source);
      try {
        // Which looks through all of a folder, whose own entries need no other.
        if (from === links.held) await links.leaves(entry);
        // Asked after that walk: the session may make a folder of this name meanwhile.
        const bothFolders = entry.isDirectory() && (await statOf(target))?.isDirectory();
        if (bothFolders && (await canChange(source)) && (await canChange(target))) {
          await mergeInto(source, target, links);
          await links.landedInOwn(rel);
        } else {
          const as = path.basename(await move(source, target, links));
          await links.landed(rel, path.join(path.dirname(rel), as));
        }
      } catch (err) {
        caught('keptScratch.moveEntry', err, `${source} waits for the task's next start`);
        await links.stays(rel);
      }
    }
  } finally {
    await fs.promises.chmod(into, mode);
  }
  await removeIfEmpty(from);
}

/** The set-aside under way per task; it may outlast the restart that asked for it. */
const settingAside = new Map<string, Promise<void>>();

/**
 * Settles once no set-aside is moving the task's files: a session woken on a
 * folder being copied loses what it writes there when the source is deleted.
 * Doesn't wait for a give-back, which takes nothing from a session.
 */
export async function scratchSetAside(taskId: string): Promise<void> {
  await Promise.allSettled([settingAside.get(taskId)]);
}

/** Tasks whose files this run set aside and hasn't seen whole in a job since, and whether that was counted. */
const owed = new Map<string, 'uncounted' | 'waited'>();

async function takeOut(taskId: string, job: ClaudeJob, scratch: string): Promise<void> {
  try {
    if ((await entriesOf(scratch)).length === 0) return;
    await fs.promises.mkdir(keptDir(taskId), { recursive: true, mode: 0o700 });
    // Its links go on naming the job's folder while it is aside.
    const links = new ScratchMove(scratch, scratch, scratch);
    await move(scratch, path.join(keptDir(taskId), keptName(job)), links);
    owed.set(taskId, 'uncounted');
  } catch (err) {
    throw new ScratchNotKeptError(scratch, err);
  }
}

/**
 * Take the job's scratch files out of its folder before it is removed. Throws
 * ScratchNotKeptError when it can't, and `signal`'s reason when that aborted
 * before its turn: the job may be in use again by then.
 */
export function setScratchAside(
  taskId: string,
  job: ClaudeJob,
  signal?: AbortSignal,
): Promise<void> {
  return inTurn(taskId, async () => {
    signal?.throwIfAborted();
    const scratch = jobScratchDir(job.home, job.id);
    if (!scratch) return;
    const work = takeOut(taskId, job, scratch);
    settingAside.set(taskId, work);
    await work.finally(() => settingAside.delete(taskId));
  });
}

/**
 * Put the files set aside for the task in its job's scratch folder. Never
 * rejects: what can't be moved, or a quit cuts short, waits for the task's next start.
 */
export function giveScratchBack(taskId: string, job: ClaudeJob): Promise<void> {
  const carried = (outcome: 'kept' | 'waited' | 'lost') => {
    // A start gives back twice: as its job is made, and once it is recorded.
    if (outcome === 'waited' && owed.get(taskId) === 'waited') return;
    if (outcome === 'waited') owed.set(taskId, 'waited');
    else owed.delete(taskId);
    telemetryService.capture('scratchpad_carried', { outcome });
  };
  const waits = (err: unknown) =>
    caught('keptScratch.giveBack', err, `task ${taskId}'s scratch files wait for its next start`);
  return inTurn(taskId, async () => {
    const dir = keptDir(taskId);
    const scratch = jobScratchDir(job.home, job.id);
    if (!scratch) return;
    if ((await entriesOf(dir)).length === 0) {
      if (owed.has(taskId)) carried('lost');
      return;
    }
    await dropPartials(dir);
    // The old `tmp` of a job whose files were copied out, when that job stayed.
    await dropPartials(path.dirname(scratch));
    // Not recursive: a job that is gone must not get its folder back.
    await fs.promises.mkdir(scratch).catch((err: unknown) => {
      if (codeOf(err) !== 'EEXIST') throw err;
    });
    const kept = (await entriesOf(dir))
      .map((entry) => entry.name)
      .filter((name) => KEPT_NAME.test(name));
    // The newest first, so its files are the ones that keep their names.
    for (const name of kept.sort().reverse()) {
      const held = path.join(dir, name);
      const named = cameFrom(name, job) ?? scratch;
      await mergeInto(held, scratch, new ScratchMove(named, held, scratch)).catch(waits);
    }
    await removeIfEmpty(dir);
    carried((await entriesOf(dir)).length === 0 ? 'kept' : 'waited');
  }).catch((err: unknown) => {
    waits(err);
    carried('waited');
  });
}

/** Drop what is set aside for a deleted task. */
export function removeKeptScratch(taskId: string): void {
  owed.delete(taskId);
  // Not awaited: a scratch folder can hold whole checkouts.
  // Tried again while held: no session writes here now, and nothing deletes it later.
  void inTurn(taskId, () => retryWhileHeld(() => removeLockedTree(keptDir(taskId)))).catch((err) =>
    caught('keptScratch.remove', err, `task ${taskId}'s stay`),
  );
}
