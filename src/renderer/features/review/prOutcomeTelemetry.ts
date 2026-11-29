import { useGit } from '@renderer/features/git';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { onBranchPrs } from './prStore';
import { prOutcomes, type SeenBranchPrs } from './prOutcomes';
import { storage, track, type StorageKey } from '@renderer/platform';

/** The PRs seen per task branch (`<task id>@<branch>`), so a launch tells a
 *  new PR from one it already counted. Nothing stored, or not an object: none
 *  seen, and the next launch looks at every branch afresh, saying nothing. */
export const PR_OUTCOMES_SEEN: StorageKey<SeenBranchPrs> = {
  name: 'prOutcomesSeen',
  decode: (raw) => {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as SeenBranchPrs) : {};
  },
  encode: (seen) => JSON.stringify(seen),
};

/**
 * Task outcomes from the PR polling Dash already does (docs/telemetry.md):
 * `pr_opened` for a PR new to a task's branch, `branch_merged` when one is
 * merged. The provider only. Runs until the returned stop.
 */
export function installPrOutcomeTelemetry(): () => void {
  let seen = storage.get(PR_OUTCOMES_SEEN);
  return onBranchPrs((taskId, prs) => {
    const task = selectTaskById(useProjects.getState(), taskId);
    const branch = task && (useGit.getState().branchByTask[taskId] ?? task.branch);
    if (!branch) return;
    const listed = { [`${taskId}@${branch}`]: prs.all };
    const { opened, merged, next } = prOutcomes(seen, listed);
    seen = next;
    storage.set(PR_OUTCOMES_SEEN, seen);
    for (const pr of opened) track('pr_opened', { provider: pr.provider });
    for (const pr of merged) track('branch_merged', { provider: pr.provider });
  });
}
