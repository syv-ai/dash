import { broadcast } from '@main/utils/broadcast';
import { databaseService } from '@main/db';
import { memoryDates } from './MemoryDates';
import { newMemoryCount, resolveMemoryDir } from './projectMemory';
import { MemoryWatcher } from './MemoryWatcher';

/** The project row's "N new memories" badge, kept live by memoryWatcher; each change also goes out as `memory:changed`. */

function broadcastNewCount(projectId: string, count: number): void {
  broadcast('memory:newCount', { projectId, count });
}

/** Tells the renderer of a change in the project's memory folder, and the project's new count. */
function notifyMemoryChanged(projectId: string, memoryDir: string): void {
  // Even with no window to read the folder, a memory deleted and written again is seen as two.
  memoryDates.record(projectId, memoryDir);
  broadcast('memory:changed', { projectId, dir: memoryDir });
  void newMemoryCount(memoryDir, () => databaseService.getMemorySeenAt(projectId)).then((count) =>
    broadcastNewCount(projectId, count),
  );
}

// Built here rather than beside the class: what a change means (the badge's count) is the badge's.
/** Every project's memory folder, watched; each change goes out with the project's new count. */
export const memoryWatcher = new MemoryWatcher({
  notify: notifyMemoryChanged,
  watching: (projectId, memoryDir) => void memoryDates.record(projectId, memoryDir),
});

/** At startup: watch every project's memory, and push its count to the renderer on each change. */
export function startMemoryBadges(): Promise<void> {
  return memoryWatcher.start(databaseService.getAllProjects());
}

/** Every project's new-memory count, by project id. */
export async function newMemoryCounts(): Promise<Record<string, number>> {
  const projects = databaseService.getAllProjects();
  const counts = await Promise.all(
    projects.map(async (p) => {
      const dir = memoryWatcher.watchedDir(p.id) ?? (await resolveMemoryDir(p.path));
      return [
        p.id,
        await newMemoryCount(dir, () => databaseService.getMemorySeenAt(p.id)),
      ] as const;
    }),
  );
  return Object.fromEntries(counts);
}

/**
 * The project's memory was just looked at: nothing in it is new any more. The
 * 0 is broadcast too, after any count main sent before the look, so a count
 * already on its way can't bring the badge back. Returns when it was last
 * seen before this look, which says what was new at it.
 */
export function markMemorySeen(projectId: string): number | null {
  const seenBefore = databaseService.getMemorySeenAt(projectId);
  databaseService.setMemorySeenAt(projectId, Date.now());
  broadcastNewCount(projectId, 0);
  return seenBefore;
}
