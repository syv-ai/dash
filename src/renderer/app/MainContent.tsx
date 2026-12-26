import type { CSSProperties, ReactNode } from 'react';
import { FolderOpen } from 'lucide-react';
import { TerminalPane, ClaudeCliGate } from '@renderer/features/terminal/views';
import { ConversationPane } from '@renderer/features/conversation/views';
import { ProjectOverview } from '@renderer/features/projects/views';
import { SidebarToggle, TaskHeader } from '@renderer/features/tasks/views';
import {
  EmptyState,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@renderer/ui/primitives';
import { useShallow } from 'zustand/react/shallow';
import { storage, useResource } from '@renderer/platform';
import { openInIde } from '@renderer/features/ide';
import {
  archiveTask,
  askDeleteTask,
  openTaskSettings,
  showCommitGraph,
} from '@renderer/features/tasks';
import { useResolvedTerminalTheme } from '@renderer/features/settings';
import { claudeCli } from '@renderer/state/runtime';
import {
  selectActiveProject,
  selectActiveProjectTasks,
  selectArchivedTasks,
  selectActiveTask,
  useProjects,
} from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { cn } from '@renderer/lib';
import { layout, useLayout } from './layout/layoutStore';
import { useListFold } from '@renderer/features/editor';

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
  const archivedTasks = useProjects(useShallow((s) => selectArchivedTasks(s, s.activeProjectId)));
  const sidebarCollapsed = useLayout((s) => s.shown.leftRailed);
  // On its rail: collapsed, or beside an open editor its column there.
  const inspectorRailed = useLayout((s) => s.shown.inspectorRailed);
  const columnFolded = useListFold((s) => s.listRailed);
  const expanded = useLayout((s) => s.expanded);
  const inspectorCollapsed = inspectorRailed || (expanded && columnFolded);
  // The terminal palette's background: the sheet takes it so the Claude
  // terminal sits flush (the default palette's is the well).
  const terminalTheme = useResolvedTerminalTheme();
  const terminalBg = terminalTheme.background || undefined;
  const showConversation = useSettings((s) => s.showConversation);
  const claudeCliInfo = useResource(claudeCli, 'cli').data;

  // Without a task header the strip still drags the window and holds the
  // sidebar's toggle, where the header has it.
  const bareStrip = (
    <div className="titlebar-drag flex h-11 shrink-0 items-center px-2">
      <div className="titlebar-no-drag">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={layout.actions.toggleSidebar} />
      </div>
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
          <ProjectOverview project={activeProject} tasks={tasks} archivedTasks={archivedTasks} />
        </div>
      </>
    );
  } else {
    const terminal = (
      <TerminalPane
        key={activeTask.id}
        id={activeTask.id}
        cwd={activeTask.path}
        terminalTheme={terminalTheme}
        // A task comes back in the pane it was left in (the focus
        // tracker): the attach mustn't take the keyboard first.
        autoFocus={false}
      />
    );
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
          onShowCommitGraph={() => showCommitGraph(activeProject.id)}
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
          ) : showConversation ? (
            <ResizablePanelGroup autoSaveId="conversation-split" storage={storage.byName}>
              <ResizablePanel id="conversation" minSize="25%" defaultSize="50%">
                <div className="h-full border-r border-line bg-well">
                  <ConversationPane
                    key={activeTask.id}
                    taskId={activeTask.id}
                    cwd={activeTask.path}
                  />
                </div>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel id="conversation-terminal" minSize="25%" defaultSize="50%">
                {terminal}
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            terminal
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
