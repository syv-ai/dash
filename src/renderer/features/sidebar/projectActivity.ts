import type { Task } from '@shared/types';
import type { ActivityInfo } from '@shared/activity';
import { agentState, ROLLUP_ORDER, type RollupState } from '@renderer/features/tasks';

/**
 * A project's live tasks' activity as one state (failed > needs you > working >
 * idle), or null when no session is live: sleeping tasks get no dot.
 */
export function projectAgentState(
  liveTasks: Task[],
  taskActivity: Record<string, ActivityInfo>,
): RollupState | null {
  const states = new Set(liveTasks.map((t) => agentState(taskActivity[t.id], false)));
  return ROLLUP_ORDER.find((s) => states.has(s)) ?? null;
}
