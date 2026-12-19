import { watchFolder } from '@main/utils/watchFolder';
import { resolveMemoryDir } from './projectMemory';

// Claude writes a memory and then its MEMORY.md line in quick succession;
// one notification covers both.
const DEBOUNCE_MS = 300;

/** What a project needs to have its memory watched. */
export interface WatchedProject {
  id: string;
  path: string;
}

/** What the watcher needs outside itself. */
export interface MemoryWatcherDeps {
  /** Hears that a project's memory folder changed. */
  notify: (projectId: string, memoryDir: string) => void;
}

interface Watch {
  memoryDir: string;
  close: () => void;
}

/**
 * Watches each project's memory folder (until it exists, its nearest
 * ancestor), for as long as the project exists: the project row's "new
 * memories" badge needs to hear of a memory whenever Claude writes it. The
 * app's instance is `memoryWatcher`, built by the badge (`memoryBadge.ts`).
 */
export class MemoryWatcher {
  private readonly watches = new Map<string, Watch>();
  // Syncs run one after another, so two can't both add the same project.
  private syncing: Promise<void> = Promise.resolve();
  // Nothing is watched before start (at app start), so a project saved
  // earlier, or in a test, doesn't open watches.
  private started = false;

  private readonly notify: MemoryWatcherDeps['notify'];

  constructor(deps: MemoryWatcherDeps) {
    this.notify = deps.notify;
  }

  /** How many projects' memory folders are watched (the dev memory log). */
  watchCount(): number {
    return this.watches.size;
  }

  /** The watched memory folder of a project, or undefined when it isn't watched. */
  watchedDir(projectId: string): string | undefined {
    return this.watches.get(projectId)?.memoryDir;
  }

  /** Start watching every project's memory. Called once at app start. */
  start(projects: WatchedProject[]): Promise<void> {
    this.started = true;
    return this.sync(projects);
  }

  /**
   * Watch each project's memory folder; projects no longer listed stop. Run
   * on every project save and delete; a no-op before `start`.
   */
  sync(projects: WatchedProject[]): Promise<void> {
    if (!this.started) return this.syncing;
    this.syncing = this.syncing
      .then(() => this.syncNow(projects))
      .catch((err) => console.error('[MemoryWatcher] sync failed', err));
    return this.syncing;
  }

  /** Close every watch (quit). */
  dispose(): void {
    this.started = false;
    for (const entry of this.watches.values()) entry.close();
    this.watches.clear();
  }

  private async syncNow(projects: WatchedProject[]): Promise<void> {
    const wanted = new Map(projects.map((p) => [p.id, p.path]));
    for (const [id, entry] of this.watches) {
      if (wanted.has(id)) continue;
      entry.close();
      this.watches.delete(id);
    }
    // Every listed project is resolved again, watched or not: its memory
    // follows its repository's root, which a `git init` at or above the same
    // path moves (that save is what syncs).
    for (const [projectId, projectPath] of wanted) {
      let memoryDir: string;
      try {
        memoryDir = await resolveMemoryDir(projectPath);
      } catch (err) {
        console.warn('[MemoryWatcher] cannot resolve memory folder', projectPath, err);
        continue;
      }
      // Stopped while the folder resolved.
      if (!this.started) return;
      const entry = this.watches.get(projectId);
      if (entry?.memoryDir === memoryDir) continue;
      entry?.close();
      const close = watchFolder(memoryDir, {
        debounceMs: DEBOUNCE_MS,
        onChange: () => this.notify(projectId, memoryDir),
      });
      this.watches.set(projectId, { memoryDir, close });
    }
  }
}
