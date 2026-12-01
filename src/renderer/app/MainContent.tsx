import type { CSSProperties, ReactNode } from 'react';
import { FolderOpen, PanelLeft } from 'lucide-react';
import { TerminalPane, ClaudeCliGate } from '@renderer/features/terminal/views';
import { ProjectOverview } from '@renderer/features/projects/views';
import { TaskHeader } from '@renderer/features/tasks/views';
import { IconButton } from '@renderer/ui/components';
import { EmptyState } from '@renderer/ui/primitives';
import { useShallow } from 'zustand/react/shallow';
import { useResource } from '@renderer/platform';
import { openInIde } from '@renderer/features/ide';
import { askDeleteProject, openProjectSettings } from '@renderer/features/projects';
import { useIsDark } from '@renderer/features/settings';
import { askDeleteTask, openTaskSettings } from '@renderer/features/tasks';
import { resolveTheme } from '@renderer/features/terminal';
import { useGit } from '@renderer/features/git';
import { claudeCli } from '@renderer/state/runtime';
import {
  selectActiveProject,
  selectActiveProjectTasks,
  selectActiveTask,
  useProjects,
} from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useUi, type TaskFromPr } from '@renderer/state/ui';
import { cn } from '@renderer/lib';
import { layout } from './layout/layoutStore';
import { openNewTask } from './newTask';

// Module-level, so the views below get the same callbacks on every render.
const projectsStore = () => useProjects.getState();
const selectTask = (id: string) => projectsStore().setActiveTask(id);
const showCommitGraph = () => useGit.getState().setShowCommitGraph(true);
const closeTask = (id: string) => void projectsStore().closeTask(id);
const archiveTask = (id: string) => void projectsStore().archiveTask(id);
const restoreTask = (id: string) => void projectsStore().restoreTask(id);
const onActiveProject = (act: (id: string) => unknown) => () => {
  const id = projectsStore().activeProjectId;
  if (id) void act(id);
};
const newTask = (fromPr?: TaskFromPr) => {
  const id = projectsStore().activeProjectId;
  if (id) void openNewTask(id, fromPr);
};
const projectSettings = onActiveProject(openProjectSettings);
const deleteProject = onActiveProject(askDeleteProject);

/**
 * The centre of the shell: a rounded sheet on the chrome, 8px clear of it,
 * holding the task's header and Claude terminal — or the project overview,
 * or the empty state.
 */
export function MainContent() {
  const activeTask = useProjects(selectActiveTask);
  const activeProject = useProjects(selectActiveProject);
  // Fresh arrays every call: useShallow, or they loop.
  const tasks = useProjects(useShallow(selectActiveProjectTasks));
  const archivedTasks = useProjects(
    useShallow((s) =>
      s.activeProjectId
        ? (s.tasksByProject[s.activeProjectId] ?? []).filter((t) => t.archivedAt)
        : [],
    ),
  );
  const sidebarCollapsed = useSettings((s) => s.sidebarCollapsed);
  const inspectorCollapsed = useSettings((s) => s.changesPanelCollapsed);
  // The terminal palette's background: the sheet takes it so the Claude
  // terminal sits flush (the default palette's is the well).
  const terminalBg =
    resolveTheme(
      useSettings((s) => s.terminalTheme),
      useIsDark(),
    ).background || undefined;
  const claudeCliInfo = useResource(claudeCli, 'cli').data;
  const toggleSidebarBinding = useSettings((s) => s.keybindings.toggleSidebar);

  // Without a task header the strip still drags the window and, with the
  // sidebar collapsed, offers to bring it back.
  const bareStrip = (
    <div className="titlebar-drag flex h-11 shrink-0 items-center px-2">
      {sidebarCollapsed && (
        <div className="titlebar-no-drag">
          <IconButton
            title="Show sidebar"
            shortcut={toggleSidebarBinding}
            onClick={layout.actions.toggleSidebar}
          >
            <PanelLeft size={14} strokeWidth={1.8} />
          </IconButton>
        </div>
      )}
    </div>
  );

  let body: ReactNode;
  if (!activeProject) {
    body = (
      <>
        {bareStrip}
        <EmptyState
          icon={<FolderOpen size={14} strokeWidth={1.8} />}
          title="Open a folder to get started"
        />
      </>
    );
  } else if (!activeTask) {
    body = (
      <>
        {bareStrip}
        <div className="relative min-h-0 flex-1">
          <ProjectOverview
            project={activeProject}
            tasks={tasks}
            archivedTasks={archivedTasks}
            onSelectTask={selectTask}
            onNewTask={newTask}
            onProjectSettings={projectSettings}
            onShowCommitGraph={showCommitGraph}
            onDeleteProject={deleteProject}
            onCloseTask={closeTask}
            onTaskSettings={openTaskSettings}
            onDeleteTask={askDeleteTask}
            onArchiveTask={archiveTask}
            onRestoreTask={restoreTask}
          />
        </div>
      </>
    );
  } else {
    body = (
      <>
        <TaskHeader
          task={activeTask}
          project={activeProject}
          sidebarCollapsed={sidebarCollapsed}
          inspectorCollapsed={inspectorCollapsed}
          onToggleSidebar={layout.actions.toggleSidebar}
          onToggleInspector={layout.actions.toggleInspector}
          onOpenIde={() => void openInIde(activeTask.path)}
          onShowCommitGraph={showCommitGraph}
          onEnableRemoteControl={() => useUi.getState().setRemoteControlModalPtyId(activeTask.id)}
          onTaskSettings={() => openTaskSettings(activeTask.id)}
          onArchiveTask={() => archiveTask(activeTask.id)}
          onDeleteTask={() => askDeleteTask(activeTask.id)}
        />
        <div className="relative min-h-0 flex-1">
          {claudeCliInfo && !claudeCliInfo.supported ? (
            // Hard floor: never mount the terminal (and so never spawn) on a
            // missing or too-old CLI. No info yet means the probe hasn't
            // answered yet; the terminal mounts and pty:startDirect awaits it.
            <ClaudeCliGate info={claudeCliInfo} />
          ) : (
            <TerminalPane
              key={activeTask.id}
              id={activeTask.id}
              cwd={activeTask.path}
              permissionMode={activeTask.permissionMode}
              terminalBg={terminalBg}
            />
          )}
        </div>
      </>
    );
  }

  return (
    <div className="relative h-full bg-ground py-2 pr-2">
      {/* The gap above the sheet drags the window too. */}
      <div className="titlebar-drag absolute inset-x-0 top-0 h-2" />
      <div
        className={cn(
          'flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-line',
          terminalBg ? 'bg-(--sheet-bg)' : 'bg-well',
        )}
        style={{ '--sheet-bg': terminalBg } as CSSProperties}
      >
        {body}
      </div>
    </div>
  );
}
