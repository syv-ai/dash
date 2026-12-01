import type { Project } from '@shared/types';
import { watchDir } from '@main/utils/watchDir';

/** Quiet time after `.git` comes or goes: `git init` writes it in one burst. */
const DEBOUNCE_MS = 500;

type WatchedProject = Pick<Project, 'id' | 'path' | 'archivedAt'>;

const watches = new Map<string, { path: string; close: () => void }>();
let onChange: ((projectId: string) => void) | null = null;

/** How many project folders are watched for `.git` (the dev memory log). */
export function gitPresenceWatchCount(): number {
  return watches.size;
}

/**
 * Follow whether each unarchived project's folder holds `.git` while Dash runs:
 * one non-recursive `fs.watch` per project, telling `handler` when `.git` comes
 * or goes. Called once at app start.
 */
export function startGitPresenceWatches(
  projects: WatchedProject[],
  handler: (projectId: string) => void,
): void {
  onChange = handler;
  syncGitPresenceWatches(projects);
}

/**
 * Watch each of `projects` (unarchived) and stop watching the rest.
 * DatabaseService calls it on every project save, delete and archive. A
 * no-op before startGitPresenceWatches.
 */
export function syncGitPresenceWatches(projects: WatchedProject[]): void {
  if (!onChange) return;
  const wanted = new Map(projects.filter((p) => !p.archivedAt).map((p) => [p.id, p.path]));
  for (const [id, entry] of watches) {
    if (wanted.get(id) === entry.path) continue;
    entry.close();
    watches.delete(id);
  }
  for (const [id, dir] of wanted) {
    if (watches.has(id)) continue;
    try {
      const close = watchDir(dir, {
        filter: (name) => name === '.git',
        debounceMs: DEBOUNCE_MS,
        onChange: () => onChange?.(id),
      });
      watches.set(id, { path: dir, close });
    } catch {
      // The folder is missing: the next sync tries again.
    }
  }
}

/** Close every watch. Idempotent; called at quit. */
export function stopGitPresenceWatches(): void {
  onChange = null;
  for (const entry of watches.values()) entry.close();
  watches.clear();
}
