import { useState, useRef, useCallback, useMemo } from 'react';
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
import { useDragReorder } from '@renderer/ui/hooks';
import { IconButton, HoverSwapSlot, LIST_ROW_PX, StatusDot } from '@renderer/ui/components';
import {
  BranchChevron,
  Tree,
  TreeRow,
  ownNode,
  type TreeReveal,
  type TreeRowContext,
} from '@renderer/ui/blocks';
import type { MenuParts } from '@renderer/features/tasks/views';
import { ProjectMenuItems } from './ProjectMenuItems';
import type { Project, Task } from '@shared/types';
import { formatTokens, formatCost } from '@renderer/lib';
import { TaskCard, TASK_INDENT_PX } from './TaskCard';
import { ForeignSessionsSection } from './ForeignSessionsSection';
import { foreignSessionsFor, taskOwnership } from './foreignSessions';
import { projectTreeRows, type ProjectTreeRow } from './projectTree';
import { getProjectActivity, projectActivityDot } from './projectActivity';
import { agentState, listedActivity } from './taskStates';
import { useShallow } from 'zustand/react/shallow';
import { newMemoriesLabel, showProjectMemory } from '@renderer/features/memory';
import { openInIde } from '@renderer/features/ide';
import { useSettings } from '@renderer/state/settings';
import { useRuntime } from '@renderer/state/runtime';
import { useProjects } from '@renderer/state/projects';
import { storage } from '@renderer/platform';
import { EXPANDED_PROJECTS } from './expandedProjects';

const DROPDOWN_PARTS: MenuParts = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator };
const CONTEXT_PARTS: MenuParts = { Item: ContextMenuItem, Separator: ContextMenuSeparator };

interface ProjectsSectionProps {
  projects: Project[];
  activeProjectId: string | null;
  tasksByProject: Record<string, Task[]>;
  activeTaskId: string | null;
  unseenTaskIds?: Set<string>;
  onSelectProject: (id: string) => void;
  onOpenFolder: () => void;
  onDeleteProject: (id: string) => void;
  onProjectSettings: (id: string) => void;
  onShowCommitGraph: (projectId: string) => void;
  onSelectTask: (projectId: string, taskId: string) => void;
  onNewTask: (projectId: string) => void;
  onDeleteTask: (id: string) => void;
  onArchiveTask: (id: string) => void;
  onRestoreTask: (id: string) => void;
  onCloseTask: (id: string) => void;
  onTaskSettings: (id: string) => void;
  onReorderProjects?: (reordered: Project[]) => void;
  onReorderTasks?: (projectId: string, reordered: Task[]) => void;
  onReorderTasksCommit?: (projectId: string, reordered: Task[]) => void;
}

/** Expanded-sidebar "Projects" list: project rows, their task trees, and
 *  the per-project archived drawer. Owns expand/collapse and drag state. */
export function ProjectsSection({
  projects,
  activeProjectId,
  tasksByProject,
  activeTaskId,
  unseenTaskIds,
  onSelectProject,
  onOpenFolder,
  onDeleteProject,
  onProjectSettings,
  onShowCommitGraph,
  onSelectTask,
  onNewTask,
  onDeleteTask,
  onArchiveTask,
  onRestoreTask,
  onCloseTask,
  onTaskSettings,
  onReorderProjects,
  onReorderTasks,
  onReorderTasksCommit,
}: ProjectsSectionProps) {
  const showProjectTokens = useSettings((s) => s.showProjectTokens);
  const projectTokenStats = useRuntime((s) => s.projectTokenStats);
  // States only: a tool call re-renders the one row (`TaskCard`), not the tree.
  const taskActivity = useRuntime(useShallow((s) => listedActivity(s.taskActivity)));
  const newMemoryCounts = useRuntime((s) => s.newMemoryCounts);
  const supervisorSessions = useRuntime((s) => s.supervisorSessions);
  // Derive from the stable map reference (see the useShallow caveat in CLAUDE.md).
  const owned = useMemo(() => taskOwnership(tasksByProject), [tasksByProject]);
  const justCreatedProjectId = useProjects((s) => s.justCreatedProjectId);
  const clearJustCreatedProject = useProjects((s) => s.clearJustCreatedProject);
  const archivedProjects = useProjects((s) => s.archivedProjects);
  const archiveProject = useProjects((s) => s.archiveProject);
  const restoreProject = useProjects((s) => s.restoreProject);
  const [archivedProjectsOpen, setArchivedProjectsOpen] = useState(false);

  // Read once; each fold writes it, so it holds across restarts.
  const [expandedProjects, setExpandedProjects] = useState(() => storage.get(EXPANDED_PROJECTS));

  // Each visible task's PRs: its row reads them (`TaskCard`), which is what
  // has them looked up and swept; nothing polls from here.
  // Projects whose archived-tasks list is open.
  const [openArchived, setOpenArchived] = useState<Set<string>>(new Set());
  // Project whose "…" menu is open: its toolbar stays revealed off-hover.
  const [menuOpenProjectId, setMenuOpenProjectId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const taskOnReorder = useCallback(
    (groupId: string | undefined, reordered: Task[]) => {
      if (groupId) onReorderTasks?.(groupId, reordered);
    },
    [onReorderTasks],
  );
  const taskOnCommit = useCallback(
    (groupId: string | undefined, reordered: Task[]) => {
      if (groupId) onReorderTasksCommit?.(groupId, reordered);
    },
    [onReorderTasksCommit],
  );
  const taskGetItems = useCallback(
    (groupId: string | undefined) =>
      (tasksByProject[groupId ?? ''] || []).filter((t) => !t.archivedAt),
    [tasksByProject],
  );
  const { draggingId: draggingTaskId, getDragHandlers: getTaskDragHandlers } = useDragReorder<Task>(
    {
      onReorder: taskOnReorder,
      onCommit: taskOnCommit,
      getItems: taskGetItems,
    },
  );

  function toggleCollapse(projectId: string) {
    const next = new Set(expandedProjects);
    if (next.has(projectId)) next.delete(projectId);
    else next.add(projectId);
    setExpandedProjects(next);
    storage.set(EXPANDED_PROJECTS, next);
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
    expanded: expandedProjects,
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
  const reveal = useMemo<TreeReveal<ProjectTreeRow> | null>(
    () =>
      justCreatedProjectId
        ? {
            at: (r) => r.kind === 'project' && r.project.id === justCreatedProjectId,
            onDone: clearJustCreatedProject,
          }
        : null,
    [justCreatedProjectId, clearJustCreatedProject],
  );

  /** A project row drags to reorder the projects, previewing on every pass. */
  const projectDrag = (project: Project) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      dragIdRef.current = project.id;
      setDraggingId(project.id);
      e.dataTransfer.effectAllowed = 'move';
      const el = e.currentTarget;
      e.dataTransfer.setDragImage(el, el.offsetWidth / 2, el.offsetHeight / 2);
    },
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const fromId = dragIdRef.current;
      if (!fromId || fromId === project.id) return;
      const fromIdx = projects.findIndex((p) => p.id === fromId);
      const toIdx = projects.findIndex((p) => p.id === project.id);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
      const reordered = [...projects];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved!);
      onReorderProjects?.(reordered);
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => e.preventDefault(),
    onDragEnd: () => {
      dragIdRef.current = null;
      setDraggingId(null);
    },
  });

  const renderProject = (
    row: Extract<ProjectTreeRow, { kind: 'project' }>,
    ctx: TreeRowContext,
  ) => {
    const { project, tasks: projectTasks } = row;
    const isActive = project.id === activeProjectId;
    const isProjectCollapsed = !row.open;
    const activityDot = projectActivityDot(getProjectActivity(projectTasks, taskActivity));
    const stats = projectTokenStats[project.id];
    const tokenTip =
      showProjectTokens && stats && stats.totalTokens > 0
        ? `${formatTokens(stats.totalTokens)} tokens · ${formatCost(stats.totalCostUsd)} across ${
            stats.taskCount
          } task${stats.taskCount === 1 ? '' : 's'}`
        : null;
    const menu = {
      project,
      onShowCommitGraph: () => onShowCommitGraph(project.id),
      onSettings: () => onProjectSettings(project.id),
      onOpenMemory: () => showProjectMemory(project.id),
      onArchive: () => void archiveProject(project.id),
      onDelete: () => onDeleteProject(project.id),
    };
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <TreeRow
            ctx={ctx}
            {...projectDrag(project)}
            // 32px, the file tree's rhythm: a list of closed projects reads
            // as one block, the name keeps the row's 13px (T25).
            size="dense"
            className="group/swap"
            dragging={draggingId === project.id}
            dimmed={!isActive && isProjectCollapsed && !activityDot}
            strong={isActive}
            // A click selects and opens; Enter or Space selects and toggles.
            onActivate={(e) => {
              onSelectProject(project.id);
              if (e.type !== 'click' || isProjectCollapsed) toggleCollapse(project.id);
            }}
            leading={
              <IconButton
                size="sm"
                title={isProjectCollapsed ? 'Expand' : 'Collapse'}
                className="-ml-1.5"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(project.id);
                }}
              >
                <BranchChevron open={!isProjectCollapsed} />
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
                      {isProjectCollapsed && activityDot && (
                        <StatusDot size="sm" state={activityDot.state} label={activityDot.label} />
                      )}
                    </span>
                  }
                  actions={
                    <>
                      <IconButton
                        onClick={(e) => {
                          e.stopPropagation();
                          onNewTask(project.id);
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
                          <ProjectMenuItems {...menu} parts={DROPDOWN_PARTS} />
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
          <ProjectMenuItems
            {...menu}
            parts={CONTEXT_PARTS}
            onNewTask={() => onNewTask(project.id)}
          />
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
              <Button size="sm" variant="secondary" onClick={onOpenFolder}>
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
            state={agentState(taskActivity[task.id], !!unseenTaskIds?.has(task.id))}
            indentStep={TASK_INDENT_PX}
            drag={{
              isDragging: draggingTaskId === task.id,
              handlers: getTaskDragHandlers(task.id, row.siblings, project.id),
            }}
            onSelect={() => onSelectTask(project.id, task.id)}
            onOpenIde={() => void openInIde(task.path || project.path)}
            onClose={() => onCloseTask(task.id)}
            onSettings={() => onTaskSettings(task.id)}
            onArchive={() => onArchiveTask(task.id)}
            onDelete={() => onDeleteTask(task.id)}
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
            <ForeignSessionsSection project={row.project} onSelectTask={onSelectTask} />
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
            onRestore={() => onRestoreTask(row.task.id)}
            onDelete={() => onDeleteTask(row.task.id)}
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
            onDelete={() => onDeleteProject(row.project.id)}
          />
        );
      case 'gap':
        return <div className="h-3" />;
    }
  };

  return (
    <Tree
      aria-label="Projects"
      rows={rows}
      nodeOf={ownNode}
      reveal={reveal}
      variant="sidebar"
      className="min-h-0 flex-1"
      isSelected={(row) => row.kind === 'task' && row.task.id === activeTaskId}
      onToggle={(row) => {
        if (row.kind === 'project') toggleCollapse(row.project.id);
        else if (row.kind === 'archived') toggleArchived(row.project.id);
        else if (row.kind === 'archivedProjects') setArchivedProjectsOpen((v) => !v);
      }}
      estimateSize={estimate}
      renderRow={renderRow}
    />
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
    case 'sessions':
      return 32;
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
      onActivate={() => {}}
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
