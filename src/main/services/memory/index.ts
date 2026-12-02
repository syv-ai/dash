import { stopAllMemoryWatches } from './memoryWatches';

export { markMemorySeen, newMemoryCounts, startMemoryBadges } from './memoryBadge';
export { deleteMemory, readProjectMemory, resolveMemoryDir } from './projectMemory';
export { memoryWatchCount, syncMemoryWatches } from './memoryWatches';

/** Close every memory watch (quit). */
export function disposeMemory(): void {
  stopAllMemoryWatches();
}
