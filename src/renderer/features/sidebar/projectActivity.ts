import type { Task } from '@shared/types';
import type { ActivityInfo } from '@shared/activity';
import type { AgentState } from '@renderer/ui/components';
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

/** What a folded main task's dot can say, most urgent first: a project's
 *  roll-up, and a turn that ended unseen, as each row under it would show. */
const GROUP_ORDER: readonly AgentState[] = ['fail', 'needs', 'work', 'done', 'idle'];

/** A main task's and the tasks' under it as one state: the most urgent; asleep with no session live. */
export function groupAgentState(
  tasks: readonly Task[],
  taskActivity: Record<string, ActivityInfo>,
  unseen: ReadonlySet<string>,
): AgentState {
  const states = new Set(tasks.map((t) => agentState(taskActivity[t.id], unseen.has(t.id))));
  return GROUP_ORDER.find((s) => states.has(s)) ?? 'asleep';
}
