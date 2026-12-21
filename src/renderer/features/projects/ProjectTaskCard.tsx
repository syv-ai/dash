import { useState, type ReactNode } from 'react';
import { ArchiveRestore, Trash2 } from 'lucide-react';
import type { LinkedItem, Project, Task } from '@shared/types';
import { ago } from '@shared/time';
import { useMinuteClock } from '@renderer/platform';
import { useRuntime } from '@renderer/state/runtime';
import { useGit } from '@renderer/features/git';
import { openInIde } from '@renderer/features/ide';
import { useBranchPrs } from '@renderer/features/review';
import { PrBadge } from '@renderer/features/review/views';
import {
  archiveTask,
  askDeleteTask,
  closeTask,
  openTaskSettings,
  restoreTask,
  selectTask,
} from '@renderer/features/tasks';
import {
  LinkedItemLinks,
  MainRepoBadge,
  TaskActions,
  TaskStateDot,
} from '@renderer/features/tasks/views';
import { TaskTokenBadge } from '@renderer/features/usage/views';
import { IconButton } from '@renderer/ui/components';
import { Button, Card } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';

/** The card's footer actions show on hover or focus; they keep their room at rest, so nothing shifts. */
const revealOnHover =
  'opacity-0 transition-opacity duration-quick ease-settle group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none';

/** One line of a card's details: what it is, then its value. */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-1.5">
      <span className="type-label shrink-0">{label}</span>
      <span className="type-body min-w-0 truncate">{children}</span>
    </div>
  );
}

/** "Work items" on Azure DevOps, "Issues" elsewhere. */
function linkedItemsLabel(items: LinkedItem[]): string {
  const ado = items.some((i) => i.provider === 'ado');
  const noun = ado ? 'Work item' : 'Issue';
  return items.length === 1 ? `${noun}:` : `${noun}s:`;
}

/** The PRs from the task's branch and those linked to it; reading them has them looked
 *  up while the card shows. */
function PrDetail({ taskId }: { taskId: string }) {
  const prs = useBranchPrs(taskId);
  if (!prs || prs.all.length + prs.linked.length === 0) return null;
  return (
    <Detail label="PR:">
      <PrBadge
        prs={prs.current}
        allPrs={prs.all}
        linkedPrs={prs.linked}
        size="sm"
        taskId={taskId}
      />
    </Detail>
  );
}

/**
 * A live task on the project page: its state dot and name (the card's one
 * press, which opens the task), branch, worktree, linked items and PRs, and a
 * footer with its age, tokens and actions.
 */
export function ProjectTaskCard({ project, task }: { project: Project; task: Task }) {
  const now = useMinuteClock();
  const activity = useRuntime((s) => s.taskActivity[task.id]);
  const branch = useGit((s) => s.branchByTask[task.id]) ?? task.branch;
  // Its "…" menu open: the actions stay shown off-hover.
  const [menuOpen, setMenuOpen] = useState(false);
  const linkedItems = task.linkedItems ?? [];

  return (
    <Card interactive padding="none" className="group">
      <div className="flex h-full flex-col p-4">
        <div className="mb-3 flex min-w-0 items-start gap-2.5 pr-6">
          <span className="mt-1.5 shrink-0">
            <TaskStateDot info={activity} />
          </span>
          <h3 className="type-heading min-w-0 flex-1 wrap-break-word">
            <Button
              variant="bare"
              stretched
              className="text-left"
              onClick={() => selectTask(project.id, task.id)}
            >
              {task.name}
            </Button>
          </h3>
          {!task.useWorktree && (
            <span className="mt-0.5 shrink-0">
              <MainRepoBadge task={task} />
            </span>
          )}
        </div>

        <div className="flex w-full flex-1 flex-col gap-1.5 overflow-hidden">
          {project.isGitRepo && branch && <Detail label="Branch:">{branch}</Detail>}
          {task.useWorktree && task.path && (
            <Detail label="Worktree:">{task.path.split(/[\\/]/).slice(-2).join('/')}</Detail>
          )}
          {linkedItems.length > 0 && (
            <Detail label={linkedItemsLabel(linkedItems)}>
              <LinkedItemLinks items={linkedItems} gitRemote={project.gitRemote ?? null} max={3} />
            </Detail>
          )}
          <PrDetail taskId={task.id} />
        </div>

        <div className="mt-3 flex min-w-0 items-center justify-between gap-2 border-t border-line pt-2.5">
          <div className="type-caption flex min-w-0 items-center gap-2">
            <span className="shrink-0">Updated {ago(task.updatedAt, now)}</span>
            <TaskTokenBadge taskId={task.id} size="sm" />
          </div>
          <div className={cn('shrink-0', menuOpen ? 'opacity-100' : revealOnHover)}>
            <TaskActions
              taskId={task.id}
              activityState={activity?.state}
              onOpenIde={() => void openInIde(task.path || project.path)}
              onClose={() => closeTask(task.id)}
              onSettings={() => openTaskSettings(task.id)}
              onArchive={() => archiveTask(task.id)}
              onDelete={() => askDeleteTask(task.id)}
              onMenuOpenChange={setMenuOpen}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}

/** An archived task on the project page: its name, branch and age, with restore and delete on hover. */
export function ArchivedTaskCard({ project, task }: { project: Project; task: Task }) {
  const now = useMinuteClock();
  return (
    <Card surface="well" padding="none" className="group">
      <div className="flex flex-col p-4">
        <h3 className="type-heading mb-2 truncate">{task.name}</h3>
        {project.isGitRepo && task.branch && <Detail label="Branch:">{task.branch}</Detail>}
        <div className="mt-2 flex items-center justify-between border-t border-line pt-2.5">
          <span className="type-caption">Archived {ago(task.archivedAt!, now)}</span>
          <div className={cn('flex items-center gap-0.5', revealOnHover)}>
            <IconButton onClick={() => restoreTask(task.id)} title="Restore task" size="sm">
              <ArchiveRestore size={14} strokeWidth={1.8} />
            </IconButton>
            <IconButton
              onClick={() => askDeleteTask(task.id)}
              title="Delete task"
              variant="destructive"
              size="sm"
            >
              <Trash2 size={14} strokeWidth={1.8} />
            </IconButton>
          </div>
        </div>
      </div>
    </Card>
  );
}
