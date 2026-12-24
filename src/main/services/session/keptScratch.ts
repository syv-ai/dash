import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { claudeConfigDir, jobScratchDir } from '@main/services/claude';

/**
 * A task's scratch files between two jobs. `claude rm` deletes a job's scratch
 * folder with the job, and Claude Code has no setting to keep it elsewhere, so
 * Dash sets the files aside before it removes a job and puts them in the job
 * that follows. They stay aside, over a quit too, until a job has them.
 */

/** `<userData>/scratchpads/<taskId>`: one folder in it per job the files were taken from. */
function keptDir(taskId: string): string {
  return path.join(app.getPath('userData'), 'scratchpads', taskId);
}

/** `<ms>-<jobId>`, so the newest sorts last; a copy cut short has another name. */
const KEPT_NAME = /^\d+-[\w-]+$/;

/** `readdir`, with nothing in a folder that isn't there. */
async function entriesOf(dir: string): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/** Sockets and pipes can't be copied, and are nothing without their process. */
async function isCopyable(file: string): Promise<boolean> {
  const stat = await fs.promises.lstat(file);
  return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
}

/** Move `from` to `to`, a free name: whole or not at all. */
async function move(from: string, to: string): Promise<void> {
  try {
    await fs.promises.rename(from, to);
    return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw err;
  }
  // Another volume, or something in it is open, which Windows won't move but does read.
  const partial = `${to}.${crypto.randomBytes(4).toString('hex')}.partial`;
  try {
    await fs.promises.cp(from, partial, {
      recursive: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      filter: isCopyable,
    });
    await fs.promises.rename(partial, to);
  } catch (err) {
    await fs.promises.rm(partial, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  await fs.promises.rm(from, { recursive: true, force: true }).catch(() => {});
}

async function statOf(file: string): Promise<fs.Stats | null> {
  return fs.promises.lstat(file).catch(() => null);
}

/** A free name beside `file`, for the older of two files with one name. */
async function olderName(file: string): Promise<string> {
  for (let n = 1; ; n++) {
    const name = `${file}.before-restart${n > 1 ? `-${n}` : ''}`;
    if (!(await statOf(name))) return name;
  }
}

/** Move what `from` holds into `into`; what is there already keeps its name. */
async function mergeInto(from: string, into: string): Promise<void> {
  for (const entry of await entriesOf(from)) {
    const source = path.join(from, entry.name);
    const target = path.join(into, entry.name);
    const there = await statOf(target);
    if (!there) await move(source, target);
    else if (there.isDirectory() && entry.isDirectory()) await mergeInto(source, target);
    else await move(source, await olderName(target));
  }
  await fs.promises.rmdir(from);
}

/** Take the job's scratch files out of its folder before it is removed. Throws when it can't. */
export async function setScratchAside(taskId: string, jobId: string): Promise<void> {
  const scratch = jobScratchDir(claudeConfigDir(), jobId);
  if (!scratch || (await entriesOf(scratch)).length === 0) return;
  await fs.promises.mkdir(keptDir(taskId), { recursive: true, mode: 0o700 });
  await move(scratch, path.join(keptDir(taskId), `${Date.now()}-${jobId}`));
}

/**
 * Put the files set aside for the task in its job's scratch folder. Never
 * throws: what can't be moved waits for the task's next start.
 */
export async function giveScratchBack(taskId: string, jobId: string): Promise<void> {
  try {
    const kept = (await entriesOf(keptDir(taskId)))
      .map((entry) => entry.name)
      .filter((name) => KEPT_NAME.test(name));
    const scratch = jobScratchDir(claudeConfigDir(), jobId);
    if (!scratch || kept.length === 0) return;
    // Not recursive: a job that is gone must not get its folder back.
    await fs.promises.mkdir(scratch).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err;
    });
    // The newest first, so its files are the ones that keep their names.
    for (const name of kept.sort().reverse()) {
      await mergeInto(path.join(keptDir(taskId), name), scratch);
    }
  } catch (err) {
    console.warn(`[keptScratch] task ${taskId}'s scratch files wait for its next start:`, err);
  }
}

/** Drop what is set aside for a deleted task. */
export function removeKeptScratch(taskId: string): void {
  // Not awaited: a scratch folder can hold whole checkouts.
  void fs.promises
    .rm(keptDir(taskId), { recursive: true, force: true })
    .catch((err) => console.warn(`[keptScratch] removing ${taskId}'s failed:`, err));
}
