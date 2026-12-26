import { levelCells, usageColor } from '@renderer/features/usage';
import { formatMemory, useSessionMemory } from '@renderer/features/systemHealth';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { ProgressRing, RailItem, StatusDot } from '@renderer/ui/components';
import { railInitials } from './railInitials';
import { STATE_LABELS } from '@renderer/features/tasks';
import type { TaskStateRow } from './taskStates';
import { taskTooltip } from './taskTooltip';

/** A session's ring (px): an 8px clearing between it and its dot, the
 *  rail's width around it. */
const RING_PX = 28;
const RING_STROKE_PX = 2;

/**
 * The app sidebar collapsed: its live sessions, in the Tasks view's order,
 * each its state dot inside a ring of its context use and its initials
 * under them (`railInitials`), so a session is known without its name. The
 * ring reads as a task row's context does (`ContextLevel`): the Session
 * level (`levelCells`, so the figures never disagree), coloured as the
 * limits are (`usageColor`, the task rail's ramp: the ring sits apart from
 * the state dot inside it, so its green doesn't read as the session's
 * state), just the track until the session has replied or while the
 * setting hides it. The tooltip names the task, its project, state,
 * context and memory; a click selects it.
 */
export function SessionRail({
  rows,
  activeTaskId,
  onSelectTask,
}: {
  /** The live sessions, top to bottom. */
  rows: TaskStateRow[];
  activeTaskId: string | null;
  onSelectTask: (projectId: string, taskId: string) => void;
}) {
  const initials = railInitials(rows.map((r) => r.task));
  return (
    // The thin scrollbar's 3px gutter is always kept on the right; the same
    // on the left keeps the sessions centred under the foot's buttons.
    <div className="scrollbar-thin-hover flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pr-0.5 pl-1.25">
      {rows.map((row) => (
        <SessionRailItem
          key={row.task.id}
          row={row}
          caption={initials.get(row.task.id)}
          pressed={row.task.id === activeTaskId}
          onSelectTask={onSelectTask}
        />
      ))}
    </div>
  );
}

/** One session on the rail: its state dot in its context ring, its caption
 *  (the rail's initials) under them. */
export function SessionRailItem({
  row: { task, state, reason, projectName, mainTaskName },
  caption,
  shortcut,
  pressed,
  onSelectTask,
}: {
  row: TaskStateRow;
  caption?: string;
  /** The keycaps of the command that opens it, for its tooltip. */
  shortcut?: readonly string[];
  pressed: boolean;
  onSelectTask: (projectId: string, taskId: string) => void;
}) {
  const showSession = useSettings((s) => s.showUsageInline);
  const usage = useRuntime((s) => s.contextUsage[task.id]);
  const bytes = useSessionMemory().get(task.id);
  const [cell] = levelCells({ contextUsage: usage, showSession, showLimits: false, now: 0 });
  const pct = cell?.pct ?? null;
  const label = STATE_LABELS[state];
  return (
    <RailItem
      side="right"
      aria-label={`${task.name}: ${label}`}
      pressed={pressed}
      onClick={() => onSelectTask(task.projectId, task.id)}
      tooltip={taskTooltip({
        name: task.name,
        reason,
        projectName,
        mainTaskName,
        stateLabel: label,
        contextPct: pct,
        shortcut,
        // A sample lags a sleep by up to a cadence: an asleep session holds nothing.
        memory: bytes === undefined || state === 'asleep' ? undefined : formatMemory(bytes),
      })}
    >
      <ProgressRing
        value={pct}
        size={RING_PX}
        stroke={RING_STROKE_PX}
        color={pct === null ? undefined : usageColor(pct)}
        aria-label={cell?.aria ?? 'Session context used'}
      >
        <StatusDot state={state} className="block" />
      </ProgressRing>
      {caption && <span className="type-caption">{caption}</span>}
    </RailItem>
  );
}
