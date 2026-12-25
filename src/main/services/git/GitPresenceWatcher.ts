import { caught } from '@shared/caught';
import type { Project } from '@shared/types';
import { watchDir } from '@main/utils/watchDir';

/** Quiet time after `.git` comes or goes: `git init` writes it in one burst. */
const DEBOUNCE_MS = 500;

type WatchedProject = Pick<Project, 'id' | 'path' | 'archivedAt'>;

/** What the watcher needs outside itself. */
export interface GitPresenceWatcherDeps {
  /** Hears that a project's folder gained or lost `.git`. */
  onChange: (projectId: string) => void;
}

/**
 * Follows whether each unarchived project's folder holds `.git` while Dash
 * runs: one non-recursive `fs.watch` per project, telling `onChange` when
 * `.git` comes or goes. The app's instance is `gitPresenceWatcher`, built by
 * projects (`projectGit.ts`), whose handler re-detects the project.
 */
export class GitPresenceWatcher {
  private readonly watches = new Map<string, { path: string; close: () => void }>();
  private readonly onChange: GitPresenceWatcherDeps['onChange'];
  // Nothing is watched before start (at app start), so a project saved
  // earlier, or in a test, opens no watch.
  private started = false;

  constructor(deps: GitPresenceWatcherDeps) {
    this.onChange = deps.onChange;
  }

  /** How many project folders are watched for `.git` (the dev memory log). */
  watchCount(): number {
    return this.watches.size;
  }

  /** Watch `projects`. Called once at app start. */
  start(projects: WatchedProject[]): void {
    this.started = true;
    this.sync(projects);
  }

  /**
   * Watch each of `projects` (unarchived) and stop watching the rest.
   * databaseService calls it on every project save, delete and archive. A
   * no-op before `start`.
   */
  sync(projects: WatchedProject[]): void {
    if (!this.started) return;
    const wanted = new Map(projects.filter((p) => !p.archivedAt).map((p) => [p.id, p.path]));
    for (const [id, entry] of this.watches) {
      if (wanted.get(id) === entry.path) continue;
      entry.close();
      this.watches.delete(id);
    }
    for (const [id, dir] of wanted) {
      if (this.watches.has(id)) continue;
      try {
        const close = watchDir(dir, {
          filter: (name) => name === '.git',
          debounceMs: DEBOUNCE_MS,
          onChange: () => this.onChange(id),
        });
        this.watches.set(id, { path: dir, close });
      } catch (err) {
        // The folder is missing: the next sync tries again.
        caught('gitPresence.watch', err);
      }
    }
  }

  /** Close every watch. Idempotent; called at quit. */
  dispose(): void {
    this.started = false;
    for (const entry of this.watches.values()) entry.close();
    this.watches.clear();
  }
}
