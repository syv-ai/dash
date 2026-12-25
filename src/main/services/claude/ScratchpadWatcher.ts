import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { caught } from '@shared/caught';
import type { TaskScratchpad } from '@shared/agent';
import type { StoredTask } from '@shared/types';
import { checkScratchpadDir } from '@main/claudeContract/agentFileSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { broadcast } from '@main/utils/broadcast';
import { watchFolder } from '@main/utils/watchFolder';
import { databaseService } from '@main/db';
import { listPlainFolder } from '@main/services/git';
import { claudeConfigDir } from './claudePaths';
import { deriveScratchpadDir, jobScratchDir, scratchpadFromPayload } from './scratchpad';

const DEBOUNCE_MS = 200;

/** What the watcher reads of a task. */
type ScratchpadTask = Pick<StoredTask, 'path' | 'sessionId' | 'jobId'>;

/** What the watcher needs outside itself. */
export interface ScratchpadWatcherDeps {
  getTask?: (taskId: string) => ScratchpadTask | undefined;
  /** Tells the renderer the task's scratchpad moved or changed. */
  notify?: (taskId: string) => void;
}

interface Watch {
  /** Null while the task has no folder (no session yet). */
  dir: string | null;
  close: () => void;
}

/**
 * Each task's scratchpad for the Agent tab (`scratchpad.ts`): its job's `tmp/`
 * while the job exists (`claude rm` removes it), else the session scratchpad
 * its payloads last named, else the one derived from its recorded session (a
 * resumed session keeps its id, 2.1.332). The renderer names a task, never a path.
 *
 * @internal exported for its tests; the app uses `scratchpadWatcher`.
 */
export class ScratchpadWatcher {
  /** The last scratchpad a payload named, per task. */
  private readonly named = new Map<string, string>();
  /** The folder each task's watch is on, and the renderer was last told of. */
  private readonly current = new Map<string, string | null>();
  private readonly watches = new Map<string, Watch>();
  private readonly getTask: NonNullable<ScratchpadWatcherDeps['getTask']>;
  private readonly notify: NonNullable<ScratchpadWatcherDeps['notify']>;
  // Set at quit: a page's hold can still arrive while Dash quits, and must open nothing.
  private closed = false;

  constructor(deps: ScratchpadWatcherDeps = {}) {
    this.getTask = deps.getTask ?? ((taskId) => databaseService.getTask(taskId));
    this.notify = deps.notify ?? ((taskId) => broadcast('agent:scratchpadChanged', { taskId }));
  }

  /** The task's scratch folder; null when it has had no session. */
  dirFor(taskId: string): string | null {
    return this.resolve(taskId)?.dir ?? null;
  }

  /**
   * A hook or statusLine payload from the task's session: note the scratchpad
   * it names, and follow the task to a new folder (a new job, a new session).
   * Checks the dir's shape (claudeContract/); never throws into the hook path.
   * A no-op once disposed: hooks still arrive while Dash quits.
   */
  note(taskId: string, payload: Record<string, unknown>): void {
    if (this.closed) return;
    try {
      reportFindings('scratchpad', checkScratchpadDir(payload), claudeVersionFor(taskId));
      const dir = scratchpadFromPayload(payload);
      if (dir) this.named.set(taskId, dir);
      if (this.follow(taskId, this.dirFor(taskId))) this.notify(taskId);
    } catch (err) {
      caught('scratchpad.note', err, 'a payload was not read');
    }
  }

  /** The task's scratchpad and its files; null when it has had no session. */
  async read(taskId: string): Promise<TaskScratchpad | null> {
    const at = this.resolve(taskId);
    this.follow(taskId, at?.dir ?? null);
    if (!at) return null;
    const exists = fs.existsSync(at.dir);
    return {
      ...at,
      exists,
      listing: exists ? await listPlainFolder(at.dir) : { files: [], dirs: [] },
    };
  }

  /**
   * The Agent tab shows the task's scratchpad: tell it of changes until it
   * unwatches. One watch per task: who holds it is counted per page
   * (`senderWatches`).
   */
  watch(taskId: string): void {
    if (this.closed || this.watches.has(taskId)) return;
    const dir = this.dirFor(taskId);
    this.current.set(taskId, dir);
    this.watches.set(taskId, { dir, close: this.arm(taskId, dir) });
  }

  unwatch(taskId: string): void {
    this.watches.get(taskId)?.close();
    this.watches.delete(taskId);
  }

  /** Drop all the watcher holds for a deleted task: its watch and the folders it was named. */
  forget(taskId: string): void {
    this.unwatch(taskId);
    this.named.delete(taskId);
    this.current.delete(taskId);
  }

  /** Close every watch, and open none from here on (quit). */
  dispose(): void {
    this.closed = true;
    for (const watch of this.watches.values()) watch.close();
    this.watches.clear();
    this.named.clear();
    this.current.clear();
  }

  /** The task's scratch folder (see above) and the job whose it is; null when it has had no session. */
  private resolve(taskId: string): { dir: string; jobId: string | null } | null {
    const task = this.getTask(taskId);
    const job = task?.jobId ? jobScratchDir(claudeConfigDir(), task.jobId) : null;
    if (task?.jobId && job && fs.existsSync(path.dirname(job)))
      return { dir: job, jobId: task.jobId };
    const known = this.named.get(taskId);
    if (known) return { dir: known, jobId: null };
    if (!task?.sessionId) return null;
    const derived = deriveScratchpadDir(task.path, task.sessionId, {
      platform: process.platform,
      uid: process.getuid?.(),
      tmpOverride: process.env.CLAUDE_CODE_TMPDIR,
      osTmp: os.tmpdir(),
    });
    return derived ? { dir: derived, jobId: null } : null;
  }

  /** Point the task's watch at `dir`; true when that moved it. */
  private follow(taskId: string, dir: string | null): boolean {
    if (this.current.has(taskId) && this.current.get(taskId) === dir) return false;
    this.current.set(taskId, dir);
    const watch = this.watches.get(taskId);
    if (watch && watch.dir !== dir) {
      watch.close();
      watch.dir = dir;
      watch.close = this.arm(taskId, dir);
    }
    return true;
  }

  private arm(taskId: string, dir: string | null): () => void {
    if (!dir) return () => {};
    return watchFolder(dir, { debounceMs: DEBOUNCE_MS, onChange: () => this.notify(taskId) });
  }
}

export const scratchpadWatcher = new ScratchpadWatcher();
