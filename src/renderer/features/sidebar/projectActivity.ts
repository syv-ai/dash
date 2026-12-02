import type { Task, ActivityInfo } from '@shared/types';
import type { AgentState } from '@renderer/ui/components';
import { agentState } from '@renderer/features/tasks';

/** A project's roll-up, most urgent first; `done` never shows, as the roll-up ignores what was seen. */
const ROLLUP_ORDER: readonly AgentState[] = ['fail', 'needs', 'work', 'idle'];

/**
 * A project's task activity as one agent state (failed > needs you > working >
 * idle), or null when no session is live: archived and sleeping tasks get no dot.
 */
export function projectAgentState(
  tasks: Task[],
  taskActivity: Record<string, ActivityInfo>,
): AgentState | null {
  const states = new Set(
    tasks.filter((t) => !t.archivedAt).map((t) => agentState(taskActivity[t.id], false)),
  );
  return ROLLUP_ORDER.find((s) => states.has(s)) ?? null;
}
