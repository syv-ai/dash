import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';

/**
 * The one file in a job's folder whose change can mean its `claude agents` row
 * changed: Claude Code renames `state.json.tmp.<hex>` over it on every state,
 * detail or wait change. Its siblings aren't row data, and `tmp/` can take
 * hundreds of writes a second.
 */
export const JOB_STATE_FILE = 'state.json';

/**
 * Whether an `fs.watch` event in a job's folder may mean its session changed.
 * A null filename (the platform didn't say which entry) counts, to be safe.
 */
export function isJobStateEvent(filename: string | null): boolean {
  return filename === null || filename === JOB_STATE_FILE;
}

/** Which job folders appeared and went since the last look. */
export function diffJobDirs(
  watched: Iterable<string>,
  present: Iterable<string>,
): { added: string[]; removed: string[] } {
  const before = new Set(watched);
  const now = new Set(present);
  return {
    added: [...now].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !now.has(id)),
  };
}

/**
 * Tells its owner when a background session may have changed: a job folder
 * appearing or going, or its `state.json` rewritten.
 *
 * On macOS one recursive watch hears every job. The system reports a folder's
 * whole tree either way, and each watch closed blocks main while libuv starts
 * the others' shared event stream again: tens of ms when file events are busy,
 * for each of a person's many old jobs.
 *
 * Elsewhere each job's folder has a watch of its own, non-recursive: writes
 * deep in `tmp/` never reach JS (Windows also reports a child folder's own
 * change, which the filters drop), and a recursive one would put an inotify
 * watch on every folder of every job's `tmp/`.
 */
export class JobsWatcher {
  private root: fs.FSWatcher | null = null;
  /** The job folders there are, each with its own watch where the root's doesn't hear it. */
  private jobs = new Map<string, fs.FSWatcher | null>();
  private readonly hearsAll = process.platform === 'darwin';

  constructor(
    private readonly dir: string,
    private readonly onChange: () => void,
  ) {}

  get watching(): boolean {
    return this.root !== null;
  }

  /** Start watching; false when the jobs folder doesn't exist (yet) or can't be watched. */
  start(): boolean {
    if (this.root) return true;
    try {
      this.root = fs.watch(this.dir, { recursive: this.hearsAll }, (_event, filename) =>
        this.hear(filename),
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        caught('jobsWatcher.root', err, 'the jobs folder is not watched');
      }
      return false;
    }
    this.root.on('error', () => this.stop());
    this.sync();
    return true;
  }

  stop(): void {
    this.root?.close();
    this.root = null;
    for (const w of this.jobs.values()) w?.close();
    this.jobs.clear();
  }

  /** An event under the jobs folder: a job's folder, or, where one watch hears all, a path in one. */
  private hear(filename: string | null): void {
    const [, file, ...deeper] = filename?.split(path.sep) ?? [];
    if (file === undefined) this.sync();
    else if (deeper.length > 0) return;
    // Unnamed, it can be any job's too.
    if (this.hearsAll && (filename === null || (file && isJobStateEvent(file)))) this.onChange();
  }

  /** Match the jobs followed to the job folders there are now. */
  private sync(): void {
    if (!this.root) return;
    let present: string[];
    try {
      present = fs
        .readdirSync(this.dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      // The jobs folder went; the root watch errors or closes with it.
      return;
    }
    const { added, removed } = diffJobDirs(this.jobs.keys(), present);
    for (const id of removed) this.unwatchJob(id);
    for (const id of added) this.watchJob(id);
    if (added.length > 0 || removed.length > 0) this.onChange();
  }

  private watchJob(id: string): void {
    if (this.hearsAll) {
      this.jobs.set(id, null);
      return;
    }
    try {
      const w = fs.watch(path.join(this.dir, id), (_event, filename) => {
        if (isJobStateEvent(filename)) this.onChange();
      });
      w.on('error', () => this.unwatchJob(id));
      this.jobs.set(id, w);
    } catch (err) {
      // Gone between readdir and watch: the root watch reports it.
      caught('jobsWatcher.job', err);
    }
  }

  private unwatchJob(id: string): void {
    this.jobs.get(id)?.close();
    this.jobs.delete(id);
  }
}
