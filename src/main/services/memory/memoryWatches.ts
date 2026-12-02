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

/** Hears that a project's memory folder changed. */
export type MemoryChangeNotifier = (projectId: string, memoryDir: string) => void;

interface Watch {
  projectPath: string;
  memoryDir: string;
  close: () => void;
}

// One watch per project, for as long as the project exists: the project row's
// "new memories" badge needs to hear of a memory whenever Claude writes it.
const watches = new Map<string, Watch>();
// Syncs run one after another, so two can't both add the same project.
let syncing: Promise<void> = Promise.resolve();
// Nothing is watched before startMemoryWatches (at app start), so a project
// saved earlier, or in a test, doesn't open watches.
let notify: MemoryChangeNotifier | null = null;

/** How many projects' memory folders are watched (the dev memory log). */
export function memoryWatchCount(): number {
  return watches.size;
}

/** The watched memory folder of a project, or undefined when it isn't watched. */
export function watchedMemoryDir(projectId: string): string | undefined {
  return watches.get(projectId)?.memoryDir;
}

async function sync(projects: WatchedProject[]): Promise<void> {
  const wanted = new Map(projects.map((p) => [p.id, p.path]));
  for (const [id, entry] of watches) {
    if (wanted.get(id) === entry.projectPath) continue;
    entry.close();
    watches.delete(id);
  }
  for (const [projectId, projectPath] of wanted) {
    if (watches.has(projectId)) continue;
    let memoryDir: string;
    try {
      memoryDir = await resolveMemoryDir(projectPath);
    } catch (err) {
      console.warn('[memoryWatches] cannot resolve memory folder', projectPath, err);
      continue;
    }
    // Stopped while the folder resolved.
    if (!notify) return;
    const close = watchFolder(memoryDir, {
      debounceMs: DEBOUNCE_MS,
      onChange: () => notify?.(projectId, memoryDir),
    });
    watches.set(projectId, { projectPath, memoryDir, close });
  }
}

/** Start watching every project's memory, telling `onChange` of each change. Called once at app start. */
export function startMemoryWatches(
  projects: WatchedProject[],
  onChange: MemoryChangeNotifier,
): Promise<void> {
  notify = onChange;
  return syncMemoryWatches(projects);
}

/**
 * Watch each project's memory folder (until it exists, its nearest ancestor);
 * projects no longer listed stop. Run on every project save and delete; a
 * no-op before startMemoryWatches.
 */
export function syncMemoryWatches(projects: WatchedProject[]): Promise<void> {
  if (!notify) return syncing;
  syncing = syncing
    .then(() => sync(projects))
    .catch((err) => console.error('[memoryWatches] sync failed', err));
  return syncing;
}

/** Close every watch (quit). */
export function stopAllMemoryWatches(): void {
  notify = null;
  for (const entry of watches.values()) entry.close();
  watches.clear();
}
