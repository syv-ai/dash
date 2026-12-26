import { caught } from '@shared/caught';
import type { Project } from '@shared/types';
import { homeOfProject } from '@main/services/claude';
import { watchFolder } from '@main/utils/watchFolder';
import { resolveMemoryDir, type MemoryProject } from './projectMemory';

// Claude writes a memory and then its MEMORY.md line in quick succession;
// one notification covers both.
const DEBOUNCE_MS = 300;

/** What a project needs to have its memory watched: its memory folder follows its path and git. */
export type WatchedProject = Pick<Project, 'id' | 'path' | 'isGitRepo'>;

/** What the watcher needs outside itself. */
export interface MemoryWatcherDeps {
  /** Hears that a project's memory folder changed. */
  notify: (projectId: string, memoryDir: string) => void;
  /** Hears that a project's memory folder is watched from now on, whatever it holds. */
  watching?: (projectId: string, memoryDir: string) => void;
  /** Where a project's memory lives; by default its repository root's, asked of git. */
  resolveMemoryDir?: (project: MemoryProject) => Promise<string>;
}

interface Watch {
  /** What `memoryDir` was resolved from. */
  path: string;
  isGitRepo: boolean;
  /** The account its folder is in. */
  home: string;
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
  private readonly watching: MemoryWatcherDeps['watching'];
  private readonly resolveMemoryDir: NonNullable<MemoryWatcherDeps['resolveMemoryDir']>;

  constructor(deps: MemoryWatcherDeps) {
    this.notify = deps.notify;
    this.watching = deps.watching;
    this.resolveMemoryDir = deps.resolveMemoryDir ?? resolveMemoryDir;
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
      .catch((err) => caught('memoryWatcher.sync', err, 'sync failed'));
    return this.syncing;
  }

  /** Close every watch (quit). */
  dispose(): void {
    this.started = false;
    for (const entry of this.watches.values()) entry.close();
    this.watches.clear();
  }

  private async syncNow(projects: WatchedProject[]): Promise<void> {
    const wanted = new Set(projects.map((p) => p.id));
    for (const id of this.watches.keys()) if (!wanted.has(id)) this.unwatch(id);
    for (const project of projects) {
      const entry = this.watches.get(project.id);
      // A project's memory follows its repository's root, so it is resolved
      // again only when its path moved or its folder gained or lost its own
      // `.git` (the git presence watch saves that flip, which syncs), or as its
      // account changed.
      const home = homeOfProject(project.id).id;
      const isSame = entry?.path === project.path && entry.isGitRepo === project.isGitRepo;
      if (isSame && entry.home === home) continue;
      let memoryDir: string;
      try {
        memoryDir = await this.resolveMemoryDir(project);
      } catch (err) {
        caught('memoryWatcher.resolve', err, `no memory folder for ${project.path}`);
        // The old folder is no longer known to be the project's; the next sync tries again.
        this.unwatch(project.id);
        continue;
      }
      // Stopped while the folder resolved.
      if (!this.started) return;
      if (entry?.memoryDir === memoryDir) {
        entry.path = project.path;
        entry.isGitRepo = project.isGitRepo;
        entry.home = home;
        continue;
      }
      entry?.close();
      const close = watchFolder(memoryDir, {
        debounceMs: DEBOUNCE_MS,
        onChange: () => this.notify(project.id, memoryDir),
      });
      this.watches.set(project.id, {
        path: project.path,
        isGitRepo: project.isGitRepo,
        home,
        memoryDir,
        close,
      });
      this.watching?.(project.id, memoryDir);
    }
  }

  private unwatch(projectId: string): void {
    this.watches.get(projectId)?.close();
    this.watches.delete(projectId);
  }
}
