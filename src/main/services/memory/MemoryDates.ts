import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { isMemoryFileName } from './memoryFiles';
import { memoryDatesRepo, type AddedDates, type MemoryDatesRepo } from './memoryDatesRepo';

/** How long a memory's file must be gone to count as deleted: a write that
 *  replaces it leaves a moment without one. */
const GONE_MS = 1000;

/**
 * When each of a project's memories was added: the one owner of that record,
 * which the database keeps.
 * @internal exported for its tests; the app uses `memoryDates`.
 */
export class MemoryDates {
  /** Per memory folder, the check that what was missing from it is really deleted. */
  private readonly checks = new Map<string, NodeJS.Timeout>();

  /** Asked for at each use: the database isn't open yet when the app's instance is made. */
  constructor(private readonly repo: () => MemoryDatesRepo) {}

  /**
   * Bring the record of the project's memory folder `dir` up to what it holds
   * now, and answer it. The memories of a folder never looked at before get no
   * date; one that came since gets its file's modified time, which is right for
   * one added while Dash was closed too. Reads and writes in one turn, so two
   * looks at once can't undo each other. A failure of the database costs the
   * dates alone: it answers what is held.
   */
  record(projectId: string, dir: string): AddedDates {
    let held: AddedDates | null = null;
    try {
      const repo = this.repo();
      held = repo.get(projectId, dir);
      return this.look(repo, held, projectId, dir);
    } catch (err) {
      caught('memoryDates.record', err, `when the memories in ${dir} were added is not recorded`);
      return held ?? new Map();
    }
  }

  private look(
    repo: MemoryDatesRepo,
    held: AddedDates | null,
    projectId: string,
    dir: string,
  ): AddedDates {
    const files = memoryFilesIn(dir);
    if (!files) {
      // Not made yet, so its first memory will be a new one.
      if (!held && isNotMadeYet(dir)) repo.save(projectId, dir, new Map());
      return held ?? new Map();
    }
    if (!held) {
      const unknown = new Map(files.map((file) => [file, null]));
      repo.save(projectId, dir, unknown);
      return unknown;
    }
    const missing = [...held.keys()].filter((file) => !files.includes(file));
    const fresh = files.filter((file) => !held.has(file));
    // One gone and one new may be a rename, which keeps the file's modified time:
    // that time says nothing of when a memory of unknown date was added.
    const renamed = fresh.length === 1 && missing.length === 1 && held.get(missing[0]!) === null;
    const added = new Map(held);
    for (const file of fresh) {
      const at = modifiedAt(path.join(dir, file));
      if (at !== null) added.set(file, renamed ? null : at);
    }
    if (added.size > held.size) repo.save(projectId, dir, added);
    if (missing.length > 0) this.checkLater(projectId, dir, missing);
    return added;
  }

  /** Drop every check still to run (quit): the next start's look finds the same files missing. */
  dispose(): void {
    for (const timer of this.checks.values()) clearTimeout(timer);
    this.checks.clear();
  }

  private checkLater(projectId: string, dir: string, missing: readonly string[]): void {
    const key = `${projectId}\0${dir}`;
    clearTimeout(this.checks.get(key));
    const check = () => {
      this.checks.delete(key);
      try {
        this.forget(projectId, dir, missing);
      } catch (err) {
        caught('memoryDates.forget', err, `deleted memories of ${dir} stay recorded`);
      }
    };
    this.checks.set(key, setTimeout(check, GONE_MS));
  }

  /** Drop those of `missing` that are still not in the folder. */
  private forget(projectId: string, dir: string, missing: readonly string[]): void {
    const repo = this.repo();
    const held = repo.get(projectId, dir);
    const files = memoryFilesIn(dir);
    if (!held || !files) return;
    const added = new Map(held);
    for (const file of missing) if (!files.includes(file)) added.delete(file);
    repo.save(projectId, dir, added);
  }
}

export const memoryDates = new MemoryDates(memoryDatesRepo);

/** The memories' file names in `dir`; null when they can't be told. A folder that isn't
 *  there says nothing of its memories: it may be a link, or on a drive, that is away. */
function memoryFilesIn(dir: string): string[] | null {
  try {
    return fs.readdirSync(dir).filter(isMemoryFileName);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
      caught('memoryDates.list', err, `${dir} was not read`);
    return null;
  }
}

/** Whether Claude Code has yet to make the folder, rather than its being away: Claude's
 *  `projects` folder is there, and nothing, not even a dangling link, is at `dir`. */
function isNotMadeYet(dir: string): boolean {
  return (
    fs.existsSync(path.dirname(path.dirname(dir))) && !fs.lstatSync(dir, { throwIfNoEntry: false })
  );
}

/** Null when the file went since it was listed. */
function modifiedAt(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs;
  } catch (err) {
    caught('memoryDates.stat', err);
    return null;
  }
}
