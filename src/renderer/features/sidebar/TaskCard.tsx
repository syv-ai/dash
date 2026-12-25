import type { ReactNode } from 'react';
import { Globe } from 'lucide-react';
import type { Task } from '@shared/types';
import {
  archiveTask,
  askDeleteTask,
  closeTask,
  openTaskSettings,
  selectTask,
  STATE_LABELS,
} from '@renderer/features/tasks';
import {
  SleepTaskButton,
  TaskContextMenu,
  MainRepoBadge,
  FavoriteStar,
  TaskStateDot,
} from '@renderer/features/tasks/views';
import { BranchChevron, TreeRow, type TreeRowContext } from '@renderer/ui/blocks';
import {
  type AgentState,
  HoverSwapSlot,
  IconButton,
  ListRow,
  RowMark,
} from '@renderer/ui/components';
import { Tooltip } from '@renderer/ui/primitives';
import { PrBadge } from '@renderer/features/review/views';
import type { DragHandlers } from '@renderer/ui/hooks';
import { useRuntime } from '@renderer/state/runtime';
import { selectProjectById, useProjects } from '@renderer/state/projects';
import { useBranchPrs } from '@renderer/features/review';
import { useTaskBranch } from '@renderer/features/git';
import { levelCells } from '@renderer/features/usage';
import { useSettings } from '@renderer/state/settings';
import { openInIde } from '@renderer/features/ide';
import { formatMemory, useSessionMemory } from '@renderer/features/systemHealth';
import { isAtRest, stateReason } from './taskStates';
import { taskTooltip } from './taskTooltip';
import { ContextLevel } from './ContextLevel';
import { cn, plural } from '@renderer/lib';

/** What a main task's row shows of the tasks under it. */
export interface TaskGroupLook {
  /** How many are under it. */
  count: number;
  open: boolean;
  onToggle: () => void;
  /** Its tokens and cost, the whole group's while folded; absent when hidden or none. */
  spent?: string;
  /** Folded over the task on screen: its name reads as current. */
  holdsActive: boolean;
}

type TaskCardProps = {
  task: Task;
  /** Its dot: the task's agent state (`agentState`), or its group's while a main task is folded. */
  state: AgentState;
  /** The main task it is under, for its tooltip. */
  mainTaskName?: string;
  /** The second line (the Tasks view's project and why); none in Projects. */
  description?: ReactNode;
  /** The keycaps of the command that opens it, for its tooltip. */
  shortcut?: readonly string[];
} & (
  | {
      /** A row of a sidebar tree (Projects, Tasks). */
      placement: 'tree';
      /** From `Tree`: the row's node, selection (the active task), tab stop. */
      ctx: TreeRowContext;
      /** Pixels per tree level (a project's tasks sit `TASK_INDENT_PX` in). */
      indentStep: number;
      /** Set on a main task in the Projects view. */
      group?: TaskGroupLook;
      /** Drag to reorder (the Projects view). */
      drag?: { isDragging: boolean; handlers: DragHandlers };
      /** Set the percent column apart from the name and its marks (the Tasks
       *  view, whose rows lead with the name). */
      spacedEnd?: boolean;
    }
  | {
      /** A row of no tree (the orchestrator's), whose label is its button. */
      placement: 'alone';
      selected: boolean;
    }
);

/** The task's own folder, else its project's (a task that never got one). */
function openTaskInIde(task: Task): void {
  const project = selectProjectById(useProjects.getState(), task.projectId);
  void openInIde(task.path || project?.path || '');
}

/** A project's tasks sit 10px in: the dot just past the chevron's ink, the
 *  name under the project's name. */
export const TASK_INDENT_PX = 10;

/**
 * A task row, the same in the Tasks and Projects views and the orchestrator's
 * at the sidebar's foot (a row of no tree, whose label is its button): the state dot, the
 * name with its marks (the main-checkout M, a favourite's star, its PR,
 * remote control: `RowMark`s, after the name), the second line if any; at
 * the end one column: the context percent at rest, the sleep button in its
 * place on hover or keyboard focus, its room kept on every row. Dot and end centre
 * on the row. A main task's chevron hangs left of its dot, so its dot and name
 * stay in line with its siblings'. The task menu is right-click only.
 */
export function TaskCard(props: TaskCardProps) {
  const { task, state, description, shortcut, mainTaskName } = props;
  const group = props.placement === 'tree' ? props.group : undefined;
  const selected = props.placement === 'tree' ? props.ctx.selected : props.selected;
  // Its own entries, not the maps: one task's hook or status line re-renders its row only.
  const activityInfo = useRuntime((s) => s.taskActivity[task.id]);
  // A folded main task's state can be another task's, which this entry says nothing of.
  const isGroupState = !!group && !group.open;
  const stateInfo = isGroupState ? undefined : activityInfo;
  const usage = useRuntime((s) => s.contextUsage[task.id]);
  const hasRemoteControl = useRuntime((s) => !!s.remoteControlStates[task.id]?.url);
  // Reading them holds the lookup: a row that shows is kept up to date (`prSync`).
  const branchPrs = useBranchPrs(task.id);
  const projectName = useProjects((s) => s.projects.find((p) => p.id === task.projectId)?.name);
  const branch = useTaskBranch(task);
  const showSession = useSettings((s) => s.showUsageInline);
  const [context] = levelCells({ contextUsage: usage, showSession, showLimits: false, now: 0 });
  const memoryBytes = useSessionMemory().get(task.id);

  // What the task is, then what it has: the marks keep this order on every row.
  const badges = (group || !task.useWorktree || task.favorite || branchPrs || hasRemoteControl) && (
    <>
      {group && (
        <RowMark
          tone="neutral"
          tip={`${plural(group.count, 'task')} under it`}
          label={`${plural(group.count, 'task')} under it`}
        >
          {group.count}
        </RowMark>
      )}
      {/* Runs in the project's own checkout, not a worktree */}
      {!task.useWorktree && <MainRepoBadge task={task} />}
      {task.favorite && <FavoriteStar />}
      {branchPrs && (
        <PrBadge
          prs={branchPrs.current}
          allPrs={branchPrs.all}
          linkedPrs={branchPrs.linked}
          variant="icon"
          taskId={task.id}
        />
      )}
      {hasRemoteControl && (
        <RowMark tip="Remote control on" label="Remote control on">
          <Globe size={11} strokeWidth={1.8} className="text-state-idle" />
        </RowMark>
      )}
    </>
  );

  const open = () => selectTask(task.projectId, task.id);
  const look = {
    // Its project's rhythm (`dense`); a second line grows it.
    size: 'dense',
    className: 'group/swap',
    pressable: true,
    dimmed: isAtRest(state),
    strong: selected || !!group?.holdsActive,
    // A little more room than the row's gap between the orb and the
    // name and project. On a one-line row the orb sits a pixel
    // low: it centres on the line box, which the 13px system font's
    // caps (and the M, the star, the percent) share, but a name reads
    // by its lowercase, whose x-height centres ~1px lower. A two-line
    // row's orb centres on both lines and stays put.
    leading: (
      <>
        {group && (
          <IconButton
            size="sm"
            title={group.open ? 'Collapse' : 'Expand'}
            // As wide as its margin takes back: it hangs in the row's indent.
            className="-ml-4 w-4"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              group.onToggle();
            }}
          >
            <BranchChevron open={group.open} />
          </IconButton>
        )}
        <span className={cn('flex pr-1', !description && 'translate-y-px')}>
          <TaskStateDot state={state} info={stateInfo} />
        </span>
      </>
    ),
    badges,
    description,
    // One column at the row's end: the percent at rest, the sleep button in
    // its place on hover or keyboard focus. It is as wide as the wider of the
    // two, so the name keeps its width and a short percent leaves no slack
    // before it; right-aligned, the column lines up down the list. It is on
    // every row, sleeping ones too, at least a two-digit percent wide, so no
    // name moves as a percent comes or changes.
    trailing: (
      <span className={cn('flex', props.placement === 'tree' && props.spacedEnd && 'pl-2')}>
        <HoverSwapSlot
          reserve
          rest={<ContextLevel usage={usage} />}
          actions={
            <SleepTaskButton
              activityState={activityInfo?.state}
              onClose={() => closeTask(task.id)}
              variant="ink"
            />
          }
        />
      </span>
    ),
    // The row cuts a long name short: its tip has all of it.
    children: (
      <Tooltip
        content={taskTooltip({
          name: task.name,
          reason: isGroupState ? undefined : stateReason(state, stateInfo),
          projectName,
          mainTaskName,
          spent: group?.spent,
          branch,
          stateLabel: STATE_LABELS[state],
          contextPct: context?.pct,
          shortcut,
          // A sample lags a sleep by up to a cadence: an asleep session holds nothing.
          memory:
            memoryBytes !== undefined && state !== 'asleep' ? formatMemory(memoryBytes) : undefined,
        })}
      >
        <span>{task.name}</span>
      </Tooltip>
    ),
  } as const;

  return (
    <TaskContextMenu
      taskId={task.id}
      onOpenIde={() => openTaskInIde(task)}
      onSleep={() => closeTask(task.id)}
      onSettings={() => openTaskSettings(task.id)}
      onArchive={() => archiveTask(task.id)}
      onDelete={() => askDeleteTask(task.id)}
    >
      {props.placement === 'tree' ? (
        <TreeRow
          ctx={props.ctx}
          indentStep={props.indentStep}
          draggable={!!props.drag}
          {...props.drag?.handlers}
          dragging={props.drag?.isDragging}
          onActivate={open}
          {...look}
        />
      ) : (
        <ListRow selected={selected} labelButton={{ onClick: open }} {...look} />
      )}
    </TaskContextMenu>
  );
}
