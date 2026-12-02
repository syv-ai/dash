import type { Task, TaskTokenTotals } from '@shared/types';
import type { TokenStatsRollup } from '@shared/tokenStats';
import type { ProjectsState } from './projectsStore';

/** The tasks' tokens and cost summed, and how many tasks; a task whose totals
 *  have not loaded counts as none spent. */
export function tokenRollup(
  tasks: readonly Task[] | undefined,
  totals: Record<string, TaskTokenTotals>,
): TokenStatsRollup {
  let totalTokens = 0;
  let totalCostUsd = 0;
  for (const task of tasks ?? []) {
    totalTokens += totals[task.id]?.totalTokens ?? 0;
    totalCostUsd += totals[task.id]?.totalCostUsd ?? 0;
  }
  return { totalTokens, totalCostUsd, taskCount: tasks?.length ?? 0 };
}

/**
 * A project's tokens across its tasks, archived ones included (the list holds
 * them, as main's sum counts them). A new object: read it with `useShallow`.
 */
export const selectProjectTokenRollup = (
  s: Pick<ProjectsState, 'tasksByProject' | 'tokenTotals'>,
  projectId: string,
): TokenStatsRollup => tokenRollup(s.tasksByProject[projectId], s.tokenTotals);
