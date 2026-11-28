import { broadcast } from '@main/utils/broadcast';
import { DatabaseService } from '@main/services/DatabaseService';
import { newMemoryCount, resolveMemoryDir } from './MemoryService';
import { setMemoryChangeNotifier, startMemoryWatches, watchedMemoryDir } from './MemoryWatcher';

/**
 * The project row's "N new memories" badge: memories written since the
 * project's memory last showed (the Agent tab's Memory pane), kept live by
 * MemoryWatcher. Each change is also broadcast as `memory:changed`, for the
 * pane showing it.
 */

function broadcastNewCount(projectId: string, count: number): void {
  broadcast('memory:newCount', { projectId, count });
}

/** At startup: watch every project's memory, and push its count to the renderer on each change. */
export function startMemoryBadges(): Promise<void> {
  setMemoryChangeNotifier((projectId, memoryDir) => {
    // The Agent tab's Memory pane reads the folder again.
    broadcast('memory:changed', { projectId, dir: memoryDir });
    void newMemoryCount(memoryDir, () => DatabaseService.getMemorySeenAt(projectId)).then((count) =>
      broadcastNewCount(projectId, count),
    );
  });
  return startMemoryWatches(DatabaseService.getProjects());
}

/** Every project's new-memory count, by project id. */
export async function newMemoryCounts(): Promise<Record<string, number>> {
  const projects = DatabaseService.getProjects();
  const counts = await Promise.all(
    projects.map(async (p) => {
      const dir = watchedMemoryDir(p.id) ?? (await resolveMemoryDir(p.path));
      return [
        p.id,
        await newMemoryCount(dir, () => DatabaseService.getMemorySeenAt(p.id)),
      ] as const;
    }),
  );
  return Object.fromEntries(counts);
}

/**
 * The project's memory was just looked at: nothing in it is new any more. The
 * 0 is broadcast too, after any count main sent before the look, so a count
 * already on its way can't bring the badge back.
 */
export function markMemorySeen(projectId: string): void {
  DatabaseService.setMemorySeenAt(projectId, Date.now());
  broadcastNewCount(projectId, 0);
}
