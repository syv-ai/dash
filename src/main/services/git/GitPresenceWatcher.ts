import type { Project } from '@shared/types';
import { watchDir } from '@main/utils/watchDir';

/** Quiet time after `.git` comes or goes: `git init` writes it in one burst. */
const DEBOUNCE_MS = 500;

type WatchedProject = Pick<Project, 'id' | 'path' | 'archivedAt'>;

/**
 * Follows whether each unarchived project's folder holds `.git` while Dash
 * runs: one non-recursive `fs.watch` per project, telling the handler `start`
 * names when `.git` comes or goes.
 *
 * @internal exported for its tests; the app uses `gitPresenceWatcher`.
 */
export class GitPresenceWatcher {
  private readonly watches = new Map<string, { path: string; close: () => void }>();
  private onChange: ((projectId: string) => void) | null = null;

  /** How many project folders are watched for `.git` (the dev memory log). */
  watchCount(): number {
    return this.watches.size;
  }

  /** Watch `projects`, telling `handler` of each `.git` that comes or goes. Called once at app start. */
  start(projects: WatchedProject[], handler: (projectId: string) => void): void {
    this.onChange = handler;
    this.sync(projects);
  }

  /**
   * Watch each of `projects` (unarchived) and stop watching the rest.
   * DatabaseService calls it on every project save, delete and archive. A
   * no-op before `start`.
   */
  sync(projects: WatchedProject[]): void {
    if (!this.onChange) return;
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
          onChange: () => this.onChange?.(id),
        });
        this.watches.set(id, { path: dir, close });
      } catch {
        // The folder is missing: the next sync tries again.
      }
    }
  }

  /** Close every watch. Idempotent; called at quit. */
  dispose(): void {
    this.onChange = null;
    for (const entry of this.watches.values()) entry.close();
    this.watches.clear();
  }
}

export const gitPresenceWatcher = new GitPresenceWatcher();
