import { Plus, Search, Settings } from 'lucide-react';
import type { Project, Task } from '@shared/types';
import { ClaudeUpdateButton } from '@renderer/features/claudeUpdate/views';
import { SystemHealthButton } from '@renderer/features/systemHealth/views';
import { ipc } from '@renderer/platform';
import { IconButton } from '@renderer/ui/components';
import { ViewPanel, ViewTabs } from '@renderer/ui/blocks';
import { ProjectsSection } from './ProjectsSection';
import { SessionRail } from './SessionRail';
import { TaskStateList } from './TaskStateList';
import { UpdateBanner } from './UpdateBanner';
import { useTaskStateList } from './useTaskStateList';
import { liveRows } from './taskStates';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';

interface LeftSidebarProps {
  projects: Project[];
  activeProjectId: string | null;
  onSelectProject: (id: string) => void;
  onOpenFolder: () => void;
  onDeleteProject: (id: string) => void;
  onProjectSettings: (id: string) => void;
  tasksByProject: Record<string, Task[]>;
  activeTaskId: string | null;
  onSelectTask: (projectId: string, taskId: string) => void;
  onNewTask: (projectId: string) => void;
  onDeleteTask: (id: string) => void;
  onArchiveTask: (id: string) => void;
  onRestoreTask: (id: string) => void;
  onCloseTask: (id: string) => void;
  onTaskSettings: (id: string) => void;
  onOpenSettings: () => void;
  onShowCommitGraph: (projectId: string) => void;
  collapsed: boolean;
  unseenTaskIds?: Set<string>;
  onReorderProjects?: (reordered: Project[]) => void;
  onReorderTasks?: (projectId: string, reordered: Task[]) => void;
  onReorderTasksCommit?: (projectId: string, reordered: Task[]) => void;
  /** The view tabs' least width (px), once measured: the host keeps the
   *  sidebar at least as wide as its view row then needs
   *  (`leftSidebarMinPx`). */
  onTabsMinWidth?: (px: number) => void;
}

/** Read when rendered, not at import: the gallery installs its bridge stub after imports. */
const isMac = () => ipc().getPlatform() === 'darwin';

/**
 * The app sidebar: Projects | Tasks view tabs (`ViewTabs`' pills; counting
 * projects and live sessions) with, in the Projects view, create a project
 * (a task is made under its project) and find at the row's end, over the
 * project tree or the state-ordered task list, and settings at the foot, with
 * the health icon (Settings → System health) and the Claude Code update icon
 * beside it (above it on the rail).
 * Collapsed, it is a rail of the tasks with a live session (`SessionRail`).
 */
export function LeftSidebar(props: LeftSidebarProps) {
  const { projects, activeProjectId, tasksByProject, activeTaskId, collapsed } = props;
  const rows = useTaskStateList();
  const view = useSettings((s) => s.sidebarView);
  const setView = useSettings((s) => s.setSidebarView);
  const keybindings = useSettings((s) => s.keybindings);
  const setTaskFinderOpen = useUi((s) => s.setTaskFinderOpen);

  const settingsButton = (
    <IconButton title="Settings" shortcut={keybindings.openSettings} onClick={props.onOpenSettings}>
      <Settings size={14} strokeWidth={1.8} />
    </IconButton>
  );

  if (collapsed) {
    return (
      <div className="flex h-full flex-col items-center bg-ground pb-3">
        <div className={isMac() ? 'titlebar-drag h-11 w-full shrink-0' : 'h-2 w-full shrink-0'} />
        <SessionRail
          rows={liveRows(rows)}
          activeTaskId={activeTaskId}
          onSelectTask={props.onSelectTask}
        />
        <ClaudeUpdateButton />
        <SystemHealthButton rail onSelectTask={props.onSelectTask} />
        {settingsButton}
      </div>
    );
  }

  const projectsView = view === 'projects';
  // One list feeds both the tabs and the panel's slide order, so they can't drift.
  const viewOptions = [
    {
      value: 'projects' as const,
      label: 'Projects',
      count: projects.length,
      countLabel: 'Projects',
    },
    {
      value: 'tasks' as const,
      label: 'Tasks',
      count: liveRows(rows).length,
      countLabel: 'Live sessions',
    },
  ];

  return (
    <div className="flex h-full min-w-0 flex-col bg-ground">
      {/* On macOS the traffic lights sit in this strip; it drags the window. */}
      <div className={isMac() ? 'titlebar-drag h-11 shrink-0' : 'h-2 shrink-0'} />
      {/* The view tabs, then create and find at the row's end. */}
      <div className="flex h-9 shrink-0 items-center gap-0.5 px-2">
        <ViewTabs
          variant="pill"
          aria-label="Sidebar view"
          value={view}
          onChange={setView}
          onMinWidth={props.onTabsMinWidth}
          options={viewOptions}
        />
        <div className="min-w-0 flex-1" />
        {/* Tasks are made under their project, so only the Projects view
            creates (a project); the Tasks view keeps its slot empty, so the
            row (the tabs' fit, find) is the same in both views. Create sits
            before find, so find holds the row's end in both. */}
        {projectsView ? (
          <IconButton size="sm" title="Create project" onClick={props.onOpenFolder}>
            <Plus size={14} strokeWidth={1.8} />
          </IconButton>
        ) : (
          <div aria-hidden className="size-6 shrink-0" />
        )}
        <IconButton
          size="sm"
          title="Find a task"
          shortcut={keybindings.findTask}
          onClick={() => setTaskFinderOpen(true)}
        >
          <Search size={14} strokeWidth={1.8} />
        </IconButton>
      </div>

      <ViewPanel
        value={view}
        order={viewOptions.map((o) => o.value)}
        onChange={setView}
        className="flex min-h-0 flex-1 flex-col"
      >
        {projectsView ? (
          <ProjectsSection
            projects={projects}
            activeProjectId={activeProjectId}
            tasksByProject={tasksByProject}
            activeTaskId={activeTaskId}
            unseenTaskIds={props.unseenTaskIds}
            onSelectProject={props.onSelectProject}
            onOpenFolder={props.onOpenFolder}
            onDeleteProject={props.onDeleteProject}
            onProjectSettings={props.onProjectSettings}
            onShowCommitGraph={props.onShowCommitGraph}
            onSelectTask={props.onSelectTask}
            onNewTask={props.onNewTask}
            onDeleteTask={props.onDeleteTask}
            onArchiveTask={props.onArchiveTask}
            onRestoreTask={props.onRestoreTask}
            onCloseTask={props.onCloseTask}
            onTaskSettings={props.onTaskSettings}
            onReorderProjects={props.onReorderProjects}
            onReorderTasks={props.onReorderTasks}
            onReorderTasksCommit={props.onReorderTasksCommit}
          />
        ) : (
          <TaskStateList
            rows={rows}
            projects={projects}
            activeTaskId={activeTaskId}
            onOpenFolder={props.onOpenFolder}
            onSelectTask={props.onSelectTask}
            onCloseTask={props.onCloseTask}
            onTaskSettings={props.onTaskSettings}
            onArchiveTask={props.onArchiveTask}
            onDeleteTask={props.onDeleteTask}
          />
        )}
      </ViewPanel>

      <UpdateBanner />
      <div className="flex shrink-0 items-center gap-0.5 px-2 pt-1 pb-3">
        {settingsButton}
        <SystemHealthButton onSelectTask={props.onSelectTask} />
        <ClaudeUpdateButton />
      </div>
    </div>
  );
}
