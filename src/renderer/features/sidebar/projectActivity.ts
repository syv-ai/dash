import type { Task, ActivityInfo } from '@shared/types';
import type { AgentState } from '@renderer/ui/components';

export type ProjectActivity = 'busy' | 'idle' | 'waiting' | 'error' | null;

/**
 * A project's task activity as one status (error > waiting > busy > idle).
 * Archived and sleeping tasks are ignored: only a live session gets a dot.
 */
export function getProjectActivity(
  tasks: Task[],
  taskActivity: Record<string, ActivityInfo>,
): ProjectActivity {
  const active = tasks.filter((t) => !t.archivedAt);
  if (active.some((t) => taskActivity[t.id]?.state === 'error')) return 'error';
  if (active.some((t) => taskActivity[t.id]?.state === 'waiting')) return 'waiting';
  if (active.some((t) => taskActivity[t.id]?.state === 'busy')) return 'busy';
  if (active.some((t) => taskActivity[t.id]?.state === 'idle')) return 'idle';
  return null;
}

/**
 * The dot a collapsed project shows for its rolled-up activity, or none when
 * no session is live: idle sessions get the idle dot, like an idle task.
 */
export function projectActivityDot(
  activity: ProjectActivity,
): { state: AgentState; label: string } | null {
  switch (activity) {
    case 'error':
      return { state: 'fail', label: 'A task failed' };
    case 'waiting':
      return { state: 'needs', label: 'A task needs you' };
    case 'busy':
      return { state: 'work', label: 'Claude is working' };
    case 'idle':
      return { state: 'idle', label: 'Claude is idle' };
    default:
      return null;
  }
}
