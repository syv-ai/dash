import { Plus, Search, Settings } from 'lucide-react';
import { UpdateBanner } from '@renderer/features/appUpdate/views';
import { ClaudeUpdateButton } from '@renderer/features/claudeUpdate/views';
import { openAddProject } from '@renderer/features/projects';
import { selectTask } from '@renderer/features/tasks';
import { SystemHealthButton } from '@renderer/features/systemHealth/views';
import { cn, os } from '@renderer/lib';
import { IconButton } from '@renderer/ui/components';
import { ViewPanel, ViewTabs } from '@renderer/ui/blocks';
import { OrchestratorRow } from './OrchestratorRow';
import { ProjectsSection } from './ProjectsSection';
import { SessionRail } from './SessionRail';
import { TaskStateList } from './TaskStateList';
import { useTaskStateList } from './useTaskStateList';
import { liveRows } from './taskStates';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useChordKeys, usePane } from '@renderer/state/keyboard';
import { useUi } from '@renderer/state/ui';

interface LeftSidebarProps {
  collapsed: boolean;
  /** The view tabs' least width (px), once measured (`leftSidebarMinPx`). */
  onTabsMinWidth?: (px: number) => void;
}

const openSettings = () => useUi.getState().openSettings();

const isMac = os === 'darwin';

/**
 * The app sidebar: Projects | Tasks view tabs over the project tree or the
 * task list, the orchestrator and settings at the foot. Collapsed, it is a rail of
 * the tasks with a live session (`SessionRail`), the orchestrator's below them.
 */
export function LeftSidebar(props: LeftSidebarProps) {
  const { collapsed } = props;
  const projectCount = useProjects((s) => s.projects.length);
  const activeTaskId = useProjects((s) => s.activeTaskId);
  const rows = useTaskStateList();
  const view = useSettings((s) => s.sidebarView);
  const setView = useSettings((s) => s.setSidebarView);
  const settingsKeys = useChordKeys('app.settings');
  const findKeys = useChordKeys('palette.tasks');
  const openFolderKeys = useChordKeys('project.openFolder');
  const projectsKeys = useChordKeys('sidebar.showProjects');
  const tasksKeys = useChordKeys('sidebar.showTasks');
  const openPalette = useUi((s) => s.openPalette);
  // Collapsed or not, one pane: its rail's tasks are the same tasks.
  const pane = usePane({ id: 'appSidebar', kind: 'appSidebar' });

  const settingsButton = (
    <IconButton title="Settings" shortcut={settingsKeys} onClick={openSettings}>
      <Settings size={14} strokeWidth={1.8} />
    </IconButton>
  );

  if (collapsed) {
    return (
      <div
        {...pane}
        className={cn(pane.className, 'flex h-full flex-col items-center bg-ground pb-3')}
      >
        <div className={isMac ? 'titlebar-drag h-11 w-full shrink-0' : 'h-2 w-full shrink-0'} />
        <SessionRail rows={liveRows(rows)} activeTaskId={activeTaskId} onSelectTask={selectTask} />
        <OrchestratorRow rail />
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
      count: projectCount,
      countLabel: 'Projects',
      shortcut: projectsKeys,
    },
    {
      value: 'tasks' as const,
      label: 'Tasks',
      count: liveRows(rows).length,
      countLabel: 'Live sessions',
      shortcut: tasksKeys,
    },
  ];

  return (
    <div {...pane} className={cn(pane.className, 'flex h-full min-w-0 flex-col bg-ground')}>
      {/* On macOS the traffic lights sit in this strip; it drags the window. */}
      <div className={isMac ? 'titlebar-drag h-11 shrink-0' : 'h-2 shrink-0'} />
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
          <IconButton
            size="sm"
            title="Create project"
            shortcut={openFolderKeys}
            onClick={openAddProject}
          >
            <Plus size={14} strokeWidth={1.8} />
          </IconButton>
        ) : (
          <div aria-hidden className="size-6 shrink-0" />
        )}
        <IconButton
          size="sm"
          title="Find a task"
          shortcut={findKeys}
          onClick={() => openPalette('tasks')}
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
        {projectsView ? <ProjectsSection /> : <TaskStateList rows={rows} />}
      </ViewPanel>

      <UpdateBanner />
      <OrchestratorRow />
      <div className="flex shrink-0 items-center gap-0.5 px-2 pt-1 pb-3">
        {settingsButton}
        <SystemHealthButton onSelectTask={selectTask} />
        <ClaudeUpdateButton />
      </div>
    </div>
  );
}
