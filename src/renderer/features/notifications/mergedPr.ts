import { GitMerge } from 'lucide-react';
import { onBranchPrs } from '@renderer/features/review';
import { useProjects } from '@renderer/state/projects';
import { storage, toast, type Unsubscribe } from '@renderer/platform';
import { newlyMergedPrs, type SeenPrStates } from './mergedPrNotices';
import { seenKey } from './seenStore';

const SEEN = seenKey<SeenPrStates>('prStatesSeen');

/**
 * When polling sees a task's PR merged, offer once to archive the task. The
 * last state seen per task is kept across restarts, so a merge made while
 * Dash was closed is offered on the next launch.
 */
export function offerMergedPrs(): Unsubscribe {
  let seen = storage.get(SEEN);
  return onBranchPrs((taskId, prs) => {
    const tasks = Object.values(useProjects.getState().tasksByProject).flat();
    const byId = new Map(tasks.map((t) => [t.id, t]));
    // The newest relevant PR of the task; an empty list (none, or merged and
    // moved past) reads as no news.
    const newest = { [taskId]: prs.current[0] ?? null };
    const { merged, next } = newlyMergedPrs(
      seen,
      newest,
      new Set(byId.keys()),
      (id) => !!byId.get(id)?.archivedAt,
    );
    seen = next;
    storage.set(SEEN, seen);
    for (const id of merged) {
      const task = byId.get(id);
      const pr = newest[id];
      if (!task || !pr) continue;
      toast.offer(`PR #${pr.number} merged`, {
        meta: task.name,
        icon: GitMerge,
        key: `pr-merged:${id}`,
        action: {
          label: 'Archive',
          onClick: () => void useProjects.getState().archiveTask(id),
        },
      });
    }
  });
}
