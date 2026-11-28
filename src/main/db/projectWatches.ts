import type { Project } from '@shared/types';

/**
 * The watches that follow the project list (MemoryWatcher, gitPresenceWatch).
 * DatabaseService calls them on every project save, delete and archive;
 * main.ts sets the real ones before the database opens. The default does
 * nothing, as the real ones do before their watches start.
 */
export interface ProjectWatchPort {
  /** Keep a memory watch on every project. */
  syncMemoryWatches(projects: Project[]): void;
  /** Keep a git-presence watch on every unarchived project. */
  syncGitPresenceWatches(projects: Project[]): void;
}

const NONE: ProjectWatchPort = { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} };
let port: ProjectWatchPort = NONE;

export function setProjectWatchPort(next: ProjectWatchPort): void {
  port = next;
}

export function projectWatches(): ProjectWatchPort {
  return port;
}
