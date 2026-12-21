import type { Project } from '@shared/types';

/**
 * The watches that follow the project list (memoryWatcher, gitPresenceWatcher).
 * databaseService calls them on every project save, delete and archive;
 * main.ts passes the real ones to databaseService.initialize.
 */
export interface ProjectWatchPort {
  /** Keep a memory watch on every project. */
  syncMemoryWatches(projects: Project[]): void;
  /** Keep a git-presence watch on every unarchived project. */
  syncGitPresenceWatches(projects: Project[]): void;
}
