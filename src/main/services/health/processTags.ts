/** What the processes' tags say, over more than one listing (read by `host/`). */
import type { ProcRow } from './host';
import { stillRunning } from './processTree';
import type { ProcessTags } from './taskOwnership';

/** What `tags`, read while `before` ran, still say of `now`: a process keeps the environment it
 *  started with, so an answer holds as long as its process and no longer. */
export function tagsStillOf(
  { taskOf, hidden }: ProcessTags,
  before: readonly ProcRow[],
  now: readonly ProcRow[],
): ProcessTags {
  const same = new Set(stillRunning(before, now).map((r) => r.pid));
  return {
    taskOf: new Map([...taskOf].filter(([pid]) => same.has(pid))),
    hidden: new Set([...hidden].filter((pid) => same.has(pid))),
  };
}
