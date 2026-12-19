import type { Project } from '@shared/types';
import { unwiredPort } from '@main/utils/unwiredPort';

/**
 * The watches that follow the project list (memoryWatcher, gitPresenceWatcher).
 * DatabaseService calls them on every project save, delete and archive;
 * main.ts passes the real ones to DatabaseService.initialize.
 */
export interface ProjectWatchPort {
  /** Keep a memory watch on every project. */
  syncMemoryWatches(projects: Project[]): void;
  /** Keep a git-presence watch on every unarchived project. */
  syncGitPresenceWatches(projects: Project[]): void;
}

/** Until DatabaseService.initialize: does nothing, as the real watches do before they start, and says so once. */
export const UNWIRED_PROJECT_WATCHES: ProjectWatchPort = unwiredPort('projectWatches', {
  syncMemoryWatches: () => {},
  syncGitPresenceWatches: () => {},
});
