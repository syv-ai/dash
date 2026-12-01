import { stopAllMemoryWatches } from './MemoryWatcher';

export { markMemorySeen, newMemoryCounts, startMemoryBadges } from './memoryBadge';
export { deleteMemory, readProjectMemory, resolveMemoryDir } from './MemoryService';
export { memoryWatchCount, syncMemoryWatches } from './MemoryWatcher';

/** Close every memory watch (quit). */
export function disposeMemory(): void {
  stopAllMemoryWatches();
}
