import type { Task, ActivityInfo } from '@shared/types';
import { agentState, ROLLUP_ORDER, type RollupState } from '@renderer/features/tasks';

/**
 * A project's task activity as one state (failed > needs you > working >
 * idle), or null when no session is live: archived and sleeping tasks get no dot.
 */
export function projectAgentState(
  tasks: Task[],
  taskActivity: Record<string, ActivityInfo>,
): RollupState | null {
  const states = new Set(
    tasks.filter((t) => !t.archivedAt).map((t) => agentState(taskActivity[t.id], false)),
  );
  return ROLLUP_ORDER.find((s) => states.has(s)) ?? null;
}
