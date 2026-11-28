import { useEffect } from 'react';
import { GitMerge } from 'lucide-react';
import { useGit } from '@renderer/features/git';
import { useProjects } from '@renderer/state/projects';
import { newlyMergedPrs, type SeenPrStates } from '../../utils/mergedPrNotices';
import { toast } from '@renderer/platform';

const SEEN_KEY = 'prStatesSeen';

function readSeen(): SeenPrStates {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as SeenPrStates) : {};
  } catch {
    return {};
  }
}

function writeSeen(seen: SeenPrStates): void {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Best effort: without it a merge may be offered again after a restart.
  }
}

/**
 * When polling sees a task's PR merged, offer once to archive the task. The
 * last state seen per task is kept across restarts, so a merge made while
 * Dash was closed is offered on the next launch.
 */
export function useMergedPrToast(): void {
  useEffect(() => {
    let seen = readSeen();
    return useGit.subscribe((state, prev) => {
      if (state.prByTask === prev.prByTask) return;
      const tasks = Object.values(useProjects.getState().tasksByProject).flat();
      const byId = new Map(tasks.map((t) => [t.id, t]));
      // The newest relevant PR per task; an empty list (none, or merged and
      // moved past) reads as no news.
      const newest = Object.fromEntries(
        Object.entries(state.prByTask).map(([id, prs]) => [id, prs[0] ?? null]),
      );
      const { merged, next } = newlyMergedPrs(
        seen,
        newest,
        new Set(byId.keys()),
        (id) => !!byId.get(id)?.archivedAt,
      );
      seen = next;
      writeSeen(seen);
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
  }, []);
}
