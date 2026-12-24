import { memoryWatcher } from './memoryBadge';
import { memoryDates } from './MemoryDates';

export { markMemorySeen, memoryWatcher, newMemoryCounts, startMemoryBadges } from './memoryBadge';
export { memoryDates } from './MemoryDates';
export { deleteMemory, readProjectMemory, resolveMemoryDir } from './projectMemory';

/** Close every memory watch, and drop the checks still to run (quit). */
export function disposeMemory(): void {
  memoryWatcher.dispose();
  memoryDates.dispose();
}
