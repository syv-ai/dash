import { useGit } from '@renderer/features/git';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { onBranchPrs } from './prStore';
import { prOutcomes, type SeenBranchPrs } from './prOutcomes';
import { track } from '@renderer/platform';

const SEEN_KEY = 'prOutcomesSeen';

function readSeen(): SeenBranchPrs {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as SeenBranchPrs) : {};
  } catch {
    return {};
  }
}

function writeSeen(seen: SeenBranchPrs): void {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Best effort: without it the next launch looks at every branch afresh, and says nothing.
  }
}

/**
 * Task outcomes from the PR polling Dash already does (docs/telemetry.md):
 * `pr_opened` for a PR new to a task's branch, `branch_merged` when one is
 * merged. The provider only. Runs until the returned stop.
 */
export function installPrOutcomeTelemetry(): () => void {
  let seen = readSeen();
  return onBranchPrs((taskId, prs) => {
    const task = selectTaskById(useProjects.getState(), taskId);
    const branch = task && (useGit.getState().branchByTask[taskId] ?? task.branch);
    if (!branch) return;
    const listed = { [`${taskId}@${branch}`]: prs.all };
    const { opened, merged, next } = prOutcomes(seen, listed);
    seen = next;
    writeSeen(seen);
    for (const pr of opened) track('pr_opened', { provider: pr.provider });
    for (const pr of merged) track('branch_merged', { provider: pr.provider });
  });
}
