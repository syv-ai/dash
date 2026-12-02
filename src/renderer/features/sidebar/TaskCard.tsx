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
  stateTooltip,
} from '@renderer/features/tasks';
import {
  SleepTaskButton,
  TaskContextMenu,
  MainRepoBadge,
  FavoriteStar,
} from '@renderer/features/tasks/views';
import { TreeRow, type TreeRowContext } from '@renderer/ui/blocks';
import { StatusDot, type AgentState, HoverSwapSlot } from '@renderer/ui/components';
import { Tooltip } from '@renderer/ui/primitives';
import { PrBadge } from '@renderer/features/review/views';
import type { DragHandlers } from '@renderer/ui/hooks';
import { useRuntime } from '@renderer/state/runtime';
import { useProjects } from '@renderer/state/projects';
import { useBranchPrs } from '@renderer/features/review';
import { openInIde } from '@renderer/features/ide';
import { isAtRest } from './taskStates';
import { ContextLevel } from './ContextLevel';
import { cn } from '@renderer/lib';

interface TaskCardProps {
  task: Task;
  /** From `Tree`: the row's node, selection (the active task), tab stop. */
  ctx: TreeRowContext;
  /** The task's agent state (`agentState`), its dot. */
  state: AgentState;
  /** The second line (the Tasks view's project and why); none in Projects. */
  description?: ReactNode;
  /** Pixels per tree level (a project's tasks sit `TASK_INDENT_PX` in). */
  indentStep?: number;
  /** Drag to reorder (the Projects view). */
  drag?: { isDragging: boolean; handlers: DragHandlers };
  /** Set the percent column apart from the name and its marks (the Tasks
   *  view, whose rows lead with the name). */
  spacedEnd?: boolean;
}

/** The task's own folder, else its project's (a task that never got one). */
function openTaskInIde(task: Task): void {
  const project = useProjects.getState().projects.find((p) => p.id === task.projectId);
  void openInIde(task.path || project?.path || '');
}

/** A project's tasks sit 10px in: the dot just past the chevron's ink, the
 *  name under the project's name. */
export const TASK_INDENT_PX = 10;

/**
 * A task row, the same in the Tasks and Projects views: the state dot, the
 * name with its marks (a favourite's star, the main-checkout M: labels, not
 * controls), the second line if any; at the end the status badges, then
 * the last column: the context percent at rest, the sleep button in its
 * place on hover or keyboard focus, its room kept on every row. Dot and end centre
 * on the row. The task menu is right-click only.
 */
export function TaskCard({
  task,
  ctx,
  state,
  description,
  indentStep,
  drag,
  spacedEnd = false,
}: TaskCardProps) {
  // Its own entries, not the maps: one task's hook or status line re-renders its row only.
  const activityInfo = useRuntime((s) => s.taskActivity[task.id]);
  const usage = useRuntime((s) => s.contextUsage[task.id]);
  const hasRemoteControl = useRuntime((s) => !!s.remoteControlStates[task.id]);
  // Reading them holds the lookup: a row that shows is kept up to date (`prSync`).
  const branchPrs = useBranchPrs(task.id);

  const badges = (task.favorite || !task.useWorktree) && (
    <>
      {task.favorite && <FavoriteStar />}
      {/* Runs in the project's own checkout, not a worktree */}
      {!task.useWorktree && <MainRepoBadge task={task} />}
    </>
  );

  return (
    <TaskContextMenu
      taskId={task.id}
      onOpenIde={() => openTaskInIde(task)}
      onSleep={() => closeTask(task.id)}
      onSettings={() => openTaskSettings(task.id)}
      onArchive={() => archiveTask(task.id)}
      onDelete={() => askDeleteTask(task.id)}
    >
      <TreeRow
        ctx={ctx}
        indentStep={indentStep}
        // Its project's rhythm (`dense`); a second line grows it.
        size="dense"
        draggable={!!drag}
        {...drag?.handlers}
        className="group/swap"
        dragging={drag?.isDragging}
        pressable
        dimmed={isAtRest(state)}
        strong={ctx.selected}
        onActivate={() => selectTask(task.projectId, task.id)}
        leading={
          // A little more room than the row's gap between the orb and the
          // name and project. On a one-line row the orb sits a pixel
          // low: it centres on the line box, which the 13px system font's
          // caps (and the M, the star, the percent) share, but a name reads
          // by its lowercase, whose x-height centres ~1px lower. A two-line
          // row's orb centres on both lines and stays put.
          <span className={cn('flex pr-1', !description && 'translate-y-px')}>
            {state === 'asleep' ? (
              <StatusDot state={state} />
            ) : (
              <Tooltip content={stateTooltip(state, activityInfo)}>
                <span className="flex">
                  <StatusDot state={state} label={STATE_LABELS[state]} />
                </span>
              </Tooltip>
            )}
          </span>
        }
        badges={badges}
        description={description}
        trailing={
          <>
            {hasRemoteControl && (
              <Tooltip content="Remote control on">
                <span className="flex">
                  <Globe size={12} strokeWidth={1.8} />
                </span>
              </Tooltip>
            )}
            {branchPrs && (
              <PrBadge
                prs={branchPrs.current}
                allPrs={branchPrs.all}
                variant="icon"
                taskId={task.id}
              />
            )}
            {/* One column at the row's end: the
                percent at rest, the sleep button in its place on hover or
                keyboard focus. It is as wide as the wider of the two, so the
                name keeps its width and a short percent leaves no slack
                before it; right-aligned, the column lines up down the
                list. It is on every row, sleeping ones too, at least a
                two-digit percent wide, so no name moves as a percent comes
                or changes. */}
            <span className={cn('flex', spacedEnd && 'pl-2')}>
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
          </>
        }
      >
        {task.name}
      </TreeRow>
    </TaskContextMenu>
  );
}
