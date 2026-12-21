import { selectTask } from '@renderer/features/tasks';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { useChordKeys } from '@renderer/state/keyboard';
import { SessionRailItem } from './SessionRail';
import { initialsCandidates } from './railInitials';
import { TaskCard } from './TaskCard';
import { taskStateRow, type TaskStateRow } from './taskStates';

/** The orchestrator's row as the task lists would make it; none while it is off. */
function useOrchestratorRow(): TaskStateRow | null {
  const task = useProjects((s) => s.orchestrator?.task);
  const info = useRuntime((s) => (task ? s.taskActivity[task.id] : undefined));
  const unseen = useSettings((s) => !!task && s.unseenTaskIds.has(task.id));
  return task ? taskStateRow(task, info, unseen) : null;
}

/**
 * Dash's orchestrator at the foot of the app sidebar, above its buttons: a
 * task row as the lists show one, its reason on the second line where it has
 * one (it belongs to no project to name); collapsed, its session on the rail
 * with its initials.
 * A click opens it as a task.
 */
export function OrchestratorRow({ rail = false }: { rail?: boolean }) {
  const row = useOrchestratorRow();
  const selected = useProjects((s) => !!row && s.activeTaskId === row.task.id);
  const shortcut = useChordKeys('orchestrator.open');
  if (!row) return null;
  if (rail) {
    // Its initials as the rail draws any session's, so it reads as the
    // orchestrator asleep too; its place at the foot sets it apart from theirs.
    return (
      <SessionRailItem
        row={row}
        caption={initialsCandidates(row.task.name)[0]}
        shortcut={shortcut}
        pressed={selected}
        onSelectTask={selectTask}
      />
    );
  }
  return (
    <div className="shrink-0 px-2">
      <TaskCard
        placement="alone"
        task={row.task}
        selected={selected}
        state={row.state}
        description={row.reason}
        shortcut={shortcut}
      />
    </div>
  );
}
