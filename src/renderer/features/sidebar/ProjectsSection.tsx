import { useState, useMemo } from 'react';
import { Plus, Trash2, ArchiveRestore, MoreHorizontal, FolderPlus } from 'lucide-react';
import {
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  EmptyState,
  Button,
  Tooltip,
} from '@renderer/ui/primitives';
import { type Reveal, useDragReorder } from '@renderer/ui/hooks';
import { IconButton, HoverSwapSlot, LIST_ROW_PX, StatusDot } from '@renderer/ui/components';
import { BranchChevron, Tree, TreeRow, ownNode, type TreeRowContext } from '@renderer/ui/blocks';
import type { MenuParts } from '@renderer/features/tasks/views';
import { ProjectMenuItems } from './ProjectMenuItems';
import type { Project, Task } from '@shared/types';
import { formatCost, formatTokens, plural } from '@renderer/lib';
import { TaskCard, TASK_INDENT_PX } from './TaskCard';
import { ForeignSessionsSection } from './ForeignSessionsSection';
import { foreignSessionsFor, taskOwnership } from './foreignSessions';
import { projectTreeRows, type ProjectTreeRow } from './projectTree';
import { projectAgentState } from './projectActivity';
import {
  agentState,
  askDeleteTask,
  openNewTask,
  restoreTask,
  ROLLUP_LABELS,
} from '@renderer/features/tasks';
import { askDeleteProject, openAddProject } from '@renderer/features/projects';
import { listedActivity } from './taskStates';
import { useShallow } from 'zustand/react/shallow';
import { newMemoriesLabel, showProjectMemory, useMemoryBadges } from '@renderer/features/memory';
import { useSettings } from '@renderer/state/settings';
import { useRuntime } from '@renderer/state/runtime';
import { tokenRollup, useProjects } from '@renderer/state/projects';
import { storage } from '@renderer/platform';
import { OPEN_PROJECTS } from './openProjects';
import { useSessions } from './sessionsStore';

const DROPDOWN_PARTS: MenuParts = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator };
const CONTEXT_PARTS: MenuParts = { Item: ContextMenuItem, Separator: ContextMenuSeparator };

const selectProject = (id: string) => {
  useProjects.getState().setActiveProject(id);
  useProjects.getState().setActiveTask(null);
};
const reorderProjects = (_group: string | undefined, reordered: Project[]) =>
  useProjects.getState().reorderProjects(reordered);
const projectsInOrder = () => useProjects.getState().projects;
const reorderTasks = (projectId: string | undefined, reordered: Task[]) => {
  if (projectId) useProjects.getState().reorderTasks(projectId, reordered);
};
const commitTaskReorder = (projectId: string | undefined, reordered: Task[]) => {
  if (projectId) void useProjects.getState().commitTaskReorder(projectId, reordered);
};
const liveTasksOf = (projectId: string | undefined) =>
  (useProjects.getState().tasksByProject[projectId ?? ''] ?? []).filter((t) => !t.archivedAt);

/** Expanded-sidebar "Projects" list: project rows, their task trees, and
 *  the per-project archived drawer. Owns each project's fold and the drags. */
export function ProjectsSection() {
  const projects = useProjects((s) => s.projects);
  const tasksByProject = useProjects((s) => s.tasksByProject);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeTaskId = useProjects((s) => s.activeTaskId);
  const unseenTaskIds = useSettings((s) => s.unseenTaskIds);
  const showProjectTokens = useSettings((s) => s.showProjectTokens);
  // Only while shown: each token recompute replaces the map.
  const tokenTotals = useProjects((s) => (showProjectTokens ? s.tokenTotals : null));
  // States only: a tool call re-renders the one row (`TaskCard`), not the tree.
  const taskActivity = useRuntime(useShallow((s) => listedActivity(s.taskActivity)));
  const newMemoryCounts = useMemoryBadges((s) => s.newCounts);
  const supervisorSessions = useSessions((s) => s.sessions);
  const owned = useMemo(() => taskOwnership(tasksByProject), [tasksByProject]);
  const justCreatedProjectId = useProjects((s) => s.justCreatedProjectId);
  const clearJustCreatedProject = useProjects((s) => s.clearJustCreatedProject);
  const archivedProjects = useProjects((s) => s.archivedProjects);
  const restoreProject = useProjects((s) => s.restoreProject);
  const [archivedProjectsOpen, setArchivedProjectsOpen] = useState(false);

  // Read once; each fold writes it, so it holds across restarts.
  const [openProjects, setOpenProjects] = useState(() => storage.get(OPEN_PROJECTS));

  // Projects whose archived-tasks list is open.
  const [openArchived, setOpenArchived] = useState<Set<string>>(new Set());
  // Project whose "…" menu is open: its toolbar stays revealed off-hover.
  const [menuOpenProjectId, setMenuOpenProjectId] = useState<string | null>(null);
  // A project drag previews and saves the order on every pass (`reorderProjects`), so it has no commit.
  const projectDrag = useDragReorder<Project>({
    onReorder: reorderProjects,
    getItems: projectsInOrder,
  });
  const taskDrag = useDragReorder<Task>({
    onReorder: reorderTasks,
    onCommit: commitTaskReorder,
    getItems: liveTasksOf,
  });

  function toggleFold(projectId: string) {
    const next = new Set(openProjects);
    if (next.has(projectId)) next.delete(projectId);
    else next.add(projectId);
    setOpenProjects(next);
    storage.set(OPEN_PROJECTS, next);
  }

  function toggleArchived(projectId: string) {
    setOpenArchived((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
  }

  const rows = projectTreeRows({
    projects,
    tasksByProject,
    activeProjectId,
    openProjects,
    openArchived,
    archivedProjects,
    archivedProjectsOpen,
    hasOtherSessions: (project) =>
      foreignSessionsFor(project, supervisorSessions, owned).length > 0,
  });

  // A project just created: its row comes into view once, then the signal
  // clears (only then: a sidebar shown later still reveals it), so no later
  // render or remount scrolls to it again. Every listed project has a row;
  // one that leaves the list clears the signal (`landProjects`).
  const reveal = useMemo<Reveal<ProjectTreeRow> | null>(
    () =>
      justCreatedProjectId
        ? {
            at: (r) => r.kind === 'project' && r.project.id === justCreatedProjectId,
            onDone: clearJustCreatedProject,
          }
        : null,
    [justCreatedProjectId, clearJustCreatedProject],
  );

  const renderProject = (
    row: Extract<ProjectTreeRow, { kind: 'project' }>,
    ctx: TreeRowContext,
  ) => {
    const { project, tasks: projectTasks } = row;
    const isActive = project.id === activeProjectId;
    const open = !!row.open;
    const rollup = projectAgentState(projectTasks, taskActivity);
    const stats = tokenTotals && tokenRollup(tasksByProject[project.id], tokenTotals);
    const tokenTip =
      stats && stats.totalTokens > 0
        ? `${formatTokens(stats.totalTokens)} tokens · ${formatCost(stats.totalCostUsd)} across ${plural(stats.taskCount, 'task')}`
        : null;
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <TreeRow
            ctx={ctx}
            draggable
            {...projectDrag.getDragHandlers(project.id, projects)}
            // 32px, the file tree's rhythm: a list of closed projects reads
            // as one block, the name keeps the row's 13px.
            size="dense"
            className="group/swap"
            dragging={projectDrag.draggingId === project.id}
            dimmed={!isActive && !open && !rollup}
            strong={isActive}
            // A click selects and opens; Enter or Space selects and toggles.
            onActivate={(e) => {
              selectProject(project.id);
              if (e.type !== 'click' || !open) toggleFold(project.id);
            }}
            leading={
              <IconButton
                size="sm"
                title={open ? 'Collapse' : 'Expand'}
                className="-ml-1.5"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFold(project.id);
                }}
              >
                <BranchChevron open={open} />
              </IconButton>
            }
            trailing={
              <>
                <NewMemoryCount
                  count={newMemoryCounts[project.id] ?? 0}
                  onOpen={() => showProjectMemory(project.id)}
                />
                {/* The dot at rest; on hover (or while its menu is open)
                  "New task" and a "…" menu slide in over it. */}
                <HoverSwapSlot
                  revealed={menuOpenProjectId === project.id}
                  rest={
                    <span className="flex w-2.5 items-center justify-center">
                      {!open && rollup && (
                        <StatusDot size="sm" state={rollup} label={ROLLUP_LABELS[rollup]} />
                      )}
                    </span>
                  }
                  actions={
                    <>
                      <IconButton
                        onClick={(e) => {
                          e.stopPropagation();
                          void openNewTask(project.id);
                        }}
                        title="New task"
                        size="sm"
                      >
                        <Plus size={14} strokeWidth={1.8} />
                      </IconButton>
                      <DropdownMenu
                        onOpenChange={(open) => setMenuOpenProjectId(open ? project.id : null)}
                      >
                        <DropdownMenuTrigger asChild>
                          <IconButton
                            onClick={(e) => e.stopPropagation()}
                            title="More actions"
                            size="sm"
                          >
                            <MoreHorizontal size={14} strokeWidth={1.8} />
                          </IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                          <ProjectMenuItems project={project} parts={DROPDOWN_PARTS} />
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  }
                />
              </>
            }
          >
            {tokenTip ? (
              <Tooltip content={tokenTip}>
                <span>{project.name}</span>
              </Tooltip>
            ) : (
              project.name
            )}
          </TreeRow>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ProjectMenuItems project={project} parts={CONTEXT_PARTS} withNewTask />
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  const renderRow = (row: ProjectTreeRow, ctx: TreeRowContext) => {
    switch (row.kind) {
      case 'noProjects':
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
      case 'project':
        return renderProject(row, ctx);
      case 'task': {
        const { task, project } = row;
        return (
          <TaskCard
            task={task}
            ctx={ctx}
            state={agentState(taskActivity[task.id], unseenTaskIds.has(task.id))}
            indentStep={TASK_INDENT_PX}
            drag={{
              isDragging: taskDrag.draggingId === task.id,
              handlers: taskDrag.getDragHandlers(task.id, row.siblings, project.id),
            }}
          />
        );
      }
      case 'empty':
        // pl-2.5: TASK_INDENT_PX in, like the project's tasks.
        return (
          <div className="pl-2.5">
            <EmptyState title="No tasks yet" />
          </div>
        );
      case 'sessions':
        // Sessions in this project that no task owns: their own disclosure.
        return (
          <div className="pl-2.5">
            <ForeignSessionsSection project={row.project} />
          </div>
        );
      case 'archived':
        return (
          <TreeRow
            ctx={ctx}
            indentStep={TASK_INDENT_PX}
            size="sm"
            faint
            onActivate={() => toggleArchived(row.project.id)}
          >
            {`Archived (${row.tasks.length})`}
          </TreeRow>
        );
      case 'archivedTask':
        return (
          <ArchivedRow
            ctx={ctx}
            name={row.task.name}
            kind="task"
            onRestore={() => restoreTask(row.task.id)}
            onDelete={() => askDeleteTask(row.task.id)}
          />
        );
      case 'archivedProjects':
        return (
          <TreeRow ctx={ctx} size="sm" faint onActivate={() => setArchivedProjectsOpen((v) => !v)}>
            {`Archived projects (${row.projects.length})`}
          </TreeRow>
        );
      case 'archivedProject':
        return (
          <ArchivedRow
            ctx={ctx}
            name={row.project.name}
            kind="project"
            onRestore={() => void restoreProject(row.project.id)}
            onDelete={() => void askDeleteProject(row.project.id)}
          />
        );
      case 'gap':
        return <div className="h-3" />;
    }
  };

  // Either drag's release between or under the rows lands in the list, so it keeps its order.
  const listDrop = {
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      projectDrag.listHandlers.onDragOver(e);
      taskDrag.listHandlers.onDragOver(e);
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      projectDrag.listHandlers.onDrop(e);
      taskDrag.listHandlers.onDrop(e);
    },
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" {...listDrop}>
      <Tree
        aria-label="Projects"
        rows={rows}
        nodeOf={ownNode}
        reveal={reveal}
        variant="sidebar"
        className="min-h-0 flex-1"
        isSelected={(row) => row.kind === 'task' && row.task.id === activeTaskId}
        onToggle={(row) => {
          if (row.kind === 'project') toggleFold(row.project.id);
          else if (row.kind === 'archived') toggleArchived(row.project.id);
          else if (row.kind === 'archivedProjects') setArchivedProjectsOpen((v) => !v);
        }}
        estimateSize={estimate}
        renderRow={renderRow}
      />
    </div>
  );
}

/** A row's height before it is measured. */
function estimate(row: ProjectTreeRow): number {
  switch (row.kind) {
    case 'project':
    case 'task':
      return LIST_ROW_PX.dense;
    case 'gap':
      return 12;
    case 'noProjects':
    case 'empty':
      return 96;
    default:
      return 32;
  }
}

/** An archived task or project: its name, with restore and delete on hover. */
function ArchivedRow({
  ctx,
  name,
  kind,
  onRestore,
  onDelete,
}: {
  ctx: TreeRowContext;
  name: string;
  kind: 'task' | 'project';
  onRestore: () => void;
  onDelete: () => void;
}) {
  return (
    <TreeRow
      ctx={ctx}
      indentStep={TASK_INDENT_PX}
      size="sm"
      dimmed
      className="group/archived"
      trailing={
        <span className="hidden gap-0.5 group-hover/archived:flex group-focus-within/archived:flex">
          <IconButton onClick={onRestore} title={`Restore ${kind}`} size="sm">
            <ArchiveRestore size={13} strokeWidth={1.8} />
          </IconButton>
          <IconButton onClick={onDelete} title={`Delete ${kind}`} variant="destructive" size="sm">
            <Trash2 size={13} strokeWidth={1.8} />
          </IconButton>
        </span>
      }
    >
      {name}
    </TreeRow>
  );
}

/**
 * A count after the project name while Claude has written memories since the
 * project's memory was last opened. Clicking it opens the memory, which clears it.
 */
function NewMemoryCount({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count <= 0) return null;
  return (
    <Tooltip content={newMemoriesLabel(count)} delay={300}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={newMemoriesLabel(count)}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
      >
        <Badge size="sm">{count}</Badge>
      </Button>
    </Tooltip>
  );
}
