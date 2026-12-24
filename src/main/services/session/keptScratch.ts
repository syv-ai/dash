import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { claudeConfigDir, jobScratchDir } from '@main/services/claude';
import { IpcError } from '@main/utils/errors';

/**
 * A task's scratch files between two jobs. `claude rm` deletes a job's scratch
 * folder with the job, and Claude Code has no setting to keep it elsewhere, so
 * Dash sets the files aside before it removes a job and puts them in the job
 * that follows. They stay aside, over a quit too, until a job has them.
 *
 * What is done with one task's files goes one after the other (`inTurn`), so
 * nobody has to wait for a give-back: whatever comes next does.
 */

/** A job's scratch files couldn't be taken out: they are still in its folder. */
export class ScratchNotKeptError extends IpcError {
  constructor(scratch: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      `Dash couldn't set aside the session's scratchpad ${scratch} (${reason}), so it didn't restart the session.`,
      'UNAVAILABLE',
    );
    this.name = 'ScratchNotKeptError';
  }
}

const turns = new Map<string, Promise<unknown>>();

/** Run `work` once all that was asked for the task's files before it has settled. */
function inTurn<T>(taskId: string, work: () => Promise<T>): Promise<T> {
  const turn = (turns.get(taskId) ?? Promise.resolve()).then(work);
  // Never rejects: the next turn comes either way.
  const settled = turn.then(
    () => {},
    () => {},
  );
  turns.set(taskId, settled);
  void settled.then(() => {
    if (turns.get(taskId) === settled) turns.delete(taskId);
  });
  return turn;
}

/** `<userData>/scratchpads/<taskId>`: one folder in it per job the files were taken from. */
function keptDir(taskId: string): string {
  return path.join(app.getPath('userData'), 'scratchpads', taskId);
}

/** `<ms>-<jobId>`, so the newest sorts last. */
const KEPT_NAME = /^\d+-[\w-]+$/;

/** A copy under way, or cut short by a quit: what it was made from is still there. */
const PARTIAL_NAME = /\.[0-9a-f]{8}\.dash-partial$/;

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

/** Sockets and pipes can't be copied, and are nothing without their process. */
async function isCopyable(file: string): Promise<boolean> {
  const stat = await fs.promises.lstat(file);
  return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
}

async function statOf(file: string): Promise<fs.Stats | null> {
  return fs.promises.lstat(file).catch(() => null);
}

/** Let the owner change what `dir` holds; returns the mode it had. */
async function makeWritable(dir: string): Promise<number> {
  const mode = (await fs.promises.lstat(dir)).mode & 0o7777;
  if ((mode & 0o700) !== 0o700) await fs.promises.chmod(dir, mode | 0o700);
  return mode;
}

async function makeTreeWritable(dir: string): Promise<void> {
  await makeWritable(dir);
  for (const entry of await entriesOf(dir)) {
    if (entry.isDirectory()) await makeTreeWritable(path.join(dir, entry.name));
  }
}

/** Delete `target`, a tree with read-only folders in it too (Go's module cache makes them). */
async function removeTree(target: string): Promise<void> {
  const remove = () => fs.promises.rm(target, { recursive: true, force: true });
  try {
    await remove();
  } catch (err) {
    if (!isRefused(err) || !(await statOf(target))?.isDirectory()) throw err;
    await makeTreeWritable(target);
    await remove();
  }
}

/** Remove the copies a quit cut short in `dir`; best effort, they hold nobody up. */
async function dropPartials(dir: string): Promise<void> {
  for (const { name } of await entriesOf(dir)) {
    if (PARTIAL_NAME.test(name)) await removeTree(path.join(dir, name)).catch(() => {});
  }
}

/** `file`, or a free name beside it for the older of two files with one name. */
async function freeName(file: string): Promise<string> {
  for (let n = 0; ; n++) {
    const name = n === 0 ? file : `${file}.before-restart${n > 1 ? `-${n}` : ''}`;
    if (!(await statOf(name))) return name;
  }
}

/** Rename `from` to `file`, or beside it: a rename replaces, so the look comes right before it. */
async function renameTo(from: string, file: string): Promise<void> {
  try {
    await fs.promises.rename(from, await freeName(file));
    return;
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
}

/** Move `from` to `file`, or beside it when that name is taken: whole or not at all. */
async function move(from: string, file: string): Promise<void> {
  try {
    await renameTo(from, file);
    return;
  } catch (err) {
    if (codeOf(err) === 'ENOENT') throw err;
  }
  // Another volume, or something in it is open, which Windows won't move but does read.
  const partial = `${file}.${crypto.randomBytes(4).toString('hex')}.dash-partial`;
  try {
    await fs.promises.cp(from, partial, {
      recursive: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      filter: isCopyable,
    });
    await renameTo(partial, file);
  } catch (err) {
    await removeTree(partial).catch(() => {});
    throw err;
  }
  await removeTree(from).catch(() => {});
}

/** Move what `from` holds into `into`; what is there already keeps its name. */
async function mergeInto(from: string, into: string): Promise<void> {
  await makeWritable(from);
  const mode = await makeWritable(into);
  try {
    await dropPartials(from);
    await dropPartials(into);
    for (const entry of await entriesOf(from)) {
      const source = path.join(from, entry.name);
      const target = path.join(into, entry.name);
      if (entry.isDirectory() && (await statOf(target))?.isDirectory()) {
        await mergeInto(source, target);
      } else {
        await move(source, target);
      }
    }
  } finally {
    await fs.promises.chmod(into, mode);
  }
  await fs.promises.rmdir(from);
}

/**
 * Take the job's scratch files out of its folder before it is removed. Throws
 * ScratchNotKeptError when it can't, and `signal`'s reason when that aborted
 * before its turn: the job may be in use again by then.
 */
export function setScratchAside(
  taskId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<void> {
  return inTurn(taskId, async () => {
    signal?.throwIfAborted();
    const scratch = jobScratchDir(claudeConfigDir(), jobId);
    if (!scratch) return;
    try {
      if ((await entriesOf(scratch)).length === 0) return;
      await fs.promises.mkdir(keptDir(taskId), { recursive: true, mode: 0o700 });
      await move(scratch, path.join(keptDir(taskId), `${Date.now()}-${jobId}`));
    } catch (err) {
      throw new ScratchNotKeptError(scratch, err);
    }
  });
}

/**
 * Put the files set aside for the task in its job's scratch folder. Never
 * rejects: what can't be moved, or a quit cuts short, waits for the task's next start.
 */
export function giveScratchBack(taskId: string, jobId: string): Promise<void> {
  const waits = (err: unknown) =>
    console.warn(`[keptScratch] task ${taskId}'s scratch files wait for its next start:`, err);
  return inTurn(taskId, async () => {
    const dir = keptDir(taskId);
    const scratch = jobScratchDir(claudeConfigDir(), jobId);
    if (!scratch || (await entriesOf(dir)).length === 0) return;
    await dropPartials(dir);
    // Not recursive: a job that is gone must not get its folder back.
    await fs.promises.mkdir(scratch).catch((err: unknown) => {
      if (codeOf(err) !== 'EEXIST') throw err;
    });
    const kept = (await entriesOf(dir))
      .map((entry) => entry.name)
      .filter((name) => KEPT_NAME.test(name));
    // The newest first, so its files are the ones that keep their names.
    for (const name of kept.sort().reverse()) {
      await mergeInto(path.join(dir, name), scratch).catch(waits);
    }
    // Refused while something in it still waits.
    await fs.promises.rmdir(dir).catch(() => {});
  }).catch(waits);
}

/** Drop what is set aside for a deleted task. */
export function removeKeptScratch(taskId: string): void {
  // Not awaited: a scratch folder can hold whole checkouts.
  void inTurn(taskId, () => removeTree(keptDir(taskId))).catch((err) =>
    console.warn(`[keptScratch] removing ${taskId}'s failed:`, err),
  );
}
