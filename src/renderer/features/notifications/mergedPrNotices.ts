import type { PullRequestInfo } from '@shared/types';

/** Per task, the PR last seen for it as `<number>:<state>`. */
export type SeenPrStates = Record<string, string>;

/**
 * Which tasks' PRs were just merged, and the states to remember next. A task
 * is offered only when its PR was seen in another state before, so a merge
 * made while Dash was closed is caught but one merged the first time Dash
 * looks stays quiet. A null PR (none, or a failed fetch) keeps what was seen.
 * Nothing is forgotten: a task missing from `taskIds` may only belong to a
 * project not loaded yet.
 */
export function newlyMergedPrs(
  seen: SeenPrStates,
  newest: Record<string, PullRequestInfo | null>,
  taskIds: Set<string>,
  isArchived: (taskId: string) => boolean,
): { merged: string[]; next: SeenPrStates } {
  const next: SeenPrStates = { ...seen };
  const merged: string[] = [];
  for (const [taskId, pr] of Object.entries(newest)) {
    if (!pr) continue;
    const key = `${pr.number}:${pr.state}`;
    const before = next[taskId];
    next[taskId] = key;
    const offered = taskIds.has(taskId) && !isArchived(taskId);
    if (pr.state === 'merged' && before !== undefined && before !== key && offered) {
      merged.push(taskId);
    }
  }
  return { merged, next };
}
