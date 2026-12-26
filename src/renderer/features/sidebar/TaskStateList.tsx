import { useMemo, type ReactNode } from 'react';
import { FolderPlus } from 'lucide-react';
import { Tree, TreeRow, ownNode, type TreeRowContext } from '@renderer/ui/blocks';
import { EmptyState, Button, quietAtRest } from '@renderer/ui/primitives';
import type { AgentState } from '@renderer/ui/components';
import { allTasksLoaded, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useResource } from '@renderer/platform';
import { openAddProject } from '@renderer/features/projects';
import { byLastActive, LAUNCHED_AT, taskGroups, type TaskStateRow } from './taskStates';
import { tasksLastActive } from './lastActive';
import { taskTreeRows, type TaskTreeRow } from './taskTree';
import { openTask, showTask } from './taskKeys';
import { TaskCard } from './TaskCard';

/**
 * The left sidebar's default view: the tasks across projects in `taskGroups`,
 * the sleeping ones by their latest activity, each a `TaskCard` with its
 * project, its main task and why on a second line.
 */
export function TaskStateList({ rows: list }: { rows: TaskStateRow[] }) {
  const hasProjects = useProjects((s) => s.projects.length > 0);
  const loaded = useProjects((s) => allTasksLoaded(s.projects, s.tasksByProject));
  const activeTaskId = useProjects((s) => s.activeTaskId);
  const sleepingOpen = useSettings((s) => s.sleepingTasksOpen);
  const setSleepingOpen = useSettings((s) => s.setSleepingTasksOpen);
  const groups = useMemo(() => taskGroups(list, LAUNCHED_AT), [list]);
  // Read with the fold shut too, so opening it shows the order at once; the
  // last order stays while a changed set loads.
  const sleepingIds = useMemo(
    () => (groups.sleeping.length ? groups.sleeping.map((r) => r.task.id) : null),
    [groups.sleeping],
  );
  const lastActive = useResource(tasksLastActive, sleepingIds, { keepPrevious: true }).data;
  const rows = useMemo(
    () =>
      taskTreeRows(
        { ...groups, sleeping: byLastActive(groups.sleeping, lastActive ?? {}) },
        sleepingOpen,
      ),
    [groups, lastActive, sleepingOpen],
  );

  if (!hasProjects) {
    return (
      <EmptyState
        icon={<FolderPlus size={14} strokeWidth={1.8} />}
        title="Add a project to start"
        action={
          <Button size="sm" variant="secondary" onClick={openAddProject}>
            Add project
          </Button>
        }
      />
    );
  }
  if (list.length === 0) {
    return loaded && <EmptyState title="No tasks yet" />;
  }

  return (
    <Tree
      aria-label="Tasks"
      rows={rows}
      nodeOf={ownNode}
      variant="sidebar"
      className="min-h-0 flex-1"
      isSelected={(r) => r.kind === 'task' && r.row.task.id === activeTaskId}
      onToggle={() => setSleepingOpen(!sleepingOpen)}
      onShowRow={(r) => r.kind === 'task' && showTask(r.row.task)}
      onOpenRow={(r) => r.kind === 'task' && openTask(r.row.task)}
      estimateSize={estimate}
      renderRow={(r, ctx) => {
        if (r.kind === 'gap') return <div className="h-4" />;
        if (r.kind === 'sleeping') {
          return (
            <TreeRow ctx={ctx} faint size="sm" onActivate={() => setSleepingOpen(!sleepingOpen)}>
              {`Sleeping tasks (${r.count})`}
            </TreeRow>
          );
        }
        return <TaskStateRowItem row={r.row} ctx={ctx} />;
      }}
    />
  );
}

/** A row's height before it is measured: a task is two lines. */
function estimate(r: TaskTreeRow): number {
  if (r.kind === 'gap') return 16;
  if (r.kind === 'sleeping') return 32;
  return 54;
}

function TaskStateRowItem({ row, ctx }: { row: TaskStateRow; ctx: TreeRowContext }) {
  const { task, state, reason, projectName, mainTaskName } = row;
  // Room for the reason: with one, the main task stands for its project, which the tooltip names.
  const place = [reason && mainTaskName ? undefined : projectName, mainTaskName]
    .filter(Boolean)
    .join(' · ');
  return (
    <TaskCard
      placement="tree"
      task={task}
      ctx={ctx}
      state={state}
      // Flush at every depth: a sleeping task lines up with the live ones
      // (the tree still nests it under "Sleeping tasks" for keys and AT).
      indentStep={0}
      spacedEnd
      mainTaskName={mainTaskName}
      description={
        (place || reason) && (
          <>
            {place && <span className={quietAtRest}>{place}</span>}
            {place && reason && ' · '}
            {reason && <ReasonText state={state}>{reason}</ReasonText>}
          </>
        )
      }
    />
  );
}

/** A reason line in its state's colour (needs purple, failed red). */
function ReasonText({ state, children }: { state: AgentState; children: ReactNode }) {
  return (
    <span className={state === 'fail' ? 'text-state-fail' : 'text-state-needs'}>{children}</span>
  );
}
