import { Plus, Search, Settings } from 'lucide-react';
import type { Project, Task } from '@shared/types';
import { ClaudeUpdateButton } from '@renderer/features/claudeUpdate/views';
import { useGit } from '@renderer/features/git';
import { askDeleteProject, openProjectSettings } from '@renderer/features/projects';
import { askDeleteTask, openTaskSettings } from '@renderer/features/tasks';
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
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';

interface LeftSidebarProps {
  onNewTask: (projectId: string) => void;
  collapsed: boolean;
  /** The view tabs' least width (px), once measured (`leftSidebarMinPx`). */
  onTabsMinWidth?: (px: number) => void;
}

// Module-level, so the lists below get the same callbacks on every render.
const projectsStore = () => useProjects.getState();
const selectProject = (id: string) => {
  projectsStore().setActiveProject(id);
  projectsStore().setActiveTask(null);
};
const selectTask = (projectId: string, taskId: string) =>
  projectsStore().selectTask(projectId, taskId);
const openFolder = () => useUi.getState().setShowAddProjectModal(true);
const openSettings = () => useUi.getState().openSettings();
const deleteProject = (id: string) => void askDeleteProject(id);
const showCommitGraph = (projectId: string) => {
  projectsStore().setActiveProject(projectId);
  useGit.getState().setShowCommitGraph(true);
};
const archiveTask = (id: string) => void projectsStore().archiveTask(id);
const restoreTask = (id: string) => void projectsStore().restoreTask(id);
const closeTask = (id: string) => void projectsStore().closeTask(id);
const reorderProjects = (reordered: Project[]) => projectsStore().reorderProjects(reordered);
const reorderTasks = (projectId: string, reordered: Task[]) =>
  projectsStore().reorderTasks(projectId, reordered);
const commitTaskReorder = (projectId: string, reordered: Task[]) =>
  void projectsStore().commitTaskReorder(projectId, reordered);

/** Read when rendered, not at import: the gallery installs its bridge stub after imports. */
const isMac = () => ipc().getPlatform() === 'darwin';

/**
 * The app sidebar: Projects | Tasks view tabs over the project tree or the
 * state-ordered task list, settings at the foot. Collapsed, it is a rail of
 * the tasks with a live session (`SessionRail`).
 */
export function LeftSidebar(props: LeftSidebarProps) {
  const { collapsed } = props;
  const projects = useProjects((s) => s.projects);
  const tasksByProject = useProjects((s) => s.tasksByProject);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeTaskId = useProjects((s) => s.activeTaskId);
  const unseenTaskIds = useSettings((s) => s.unseenTaskIds);
  const rows = useTaskStateList();
  const view = useSettings((s) => s.sidebarView);
  const setView = useSettings((s) => s.setSidebarView);
  const keybindings = useSettings((s) => s.keybindings);
  const setTaskFinderOpen = useUi((s) => s.setTaskFinderOpen);

  const settingsButton = (
    <IconButton title="Settings" shortcut={keybindings.openSettings} onClick={openSettings}>
      <Settings size={14} strokeWidth={1.8} />
    </IconButton>
  );

  if (collapsed) {
    return (
      <div className="flex h-full flex-col items-center bg-ground pb-3">
        <div className={isMac() ? 'titlebar-drag h-11 w-full shrink-0' : 'h-2 w-full shrink-0'} />
        <SessionRail rows={liveRows(rows)} activeTaskId={activeTaskId} onSelectTask={selectTask} />
        <ClaudeUpdateButton />
        <SystemHealthButton rail onSelectTask={selectTask} />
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
        {/* Only the Projects view creates (tasks are made under their
            project); the Tasks view keeps the slot empty, so the row is the
            same in both views. */}
        {projectsView ? (
          <IconButton size="sm" title="Create project" onClick={openFolder}>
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
            unseenTaskIds={unseenTaskIds}
            onSelectProject={selectProject}
            onOpenFolder={openFolder}
            onDeleteProject={deleteProject}
            onProjectSettings={openProjectSettings}
            onShowCommitGraph={showCommitGraph}
            onSelectTask={selectTask}
            onNewTask={props.onNewTask}
            onDeleteTask={askDeleteTask}
            onArchiveTask={archiveTask}
            onRestoreTask={restoreTask}
            onCloseTask={closeTask}
            onTaskSettings={openTaskSettings}
            onReorderProjects={reorderProjects}
            onReorderTasks={reorderTasks}
            onReorderTasksCommit={commitTaskReorder}
          />
        ) : (
          <TaskStateList
            rows={rows}
            projects={projects}
            activeTaskId={activeTaskId}
            onOpenFolder={openFolder}
            onSelectTask={selectTask}
            onCloseTask={closeTask}
            onTaskSettings={openTaskSettings}
            onArchiveTask={archiveTask}
            onDeleteTask={askDeleteTask}
          />
        )}
      </ViewPanel>

      <UpdateBanner />
      <div className="flex shrink-0 items-center gap-0.5 px-2 pt-1 pb-3">
        {settingsButton}
        <SystemHealthButton onSelectTask={selectTask} />
        <ClaudeUpdateButton />
      </div>
    </div>
  );
}
