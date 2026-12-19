import { memoryWatcher } from './memoryBadge';

export { markMemorySeen, memoryWatcher, newMemoryCounts, startMemoryBadges } from './memoryBadge';
export { deleteMemory, readProjectMemory, resolveMemoryDir } from './projectMemory';

/** Close every memory watch (quit). */
export function disposeMemory(): void {
  memoryWatcher.dispose();
}
