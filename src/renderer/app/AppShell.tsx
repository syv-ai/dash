import React from 'react';
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
  panelEaseMs,
  EXPAND_EASE_MS,
} from '@renderer/ui/primitives';
import { RAIL_PX, HeldFrame } from '@renderer/ui/components';
import { ConfirmHost } from './hosts/ConfirmHost';
import { ErrorBoundary } from './ErrorBoundary';
import { ToastHost } from './hosts/ToastHost';
import { NewTaskHost } from './hosts/NewTaskHost';
import { SettingsHost } from './hosts/SettingsHost';
import { ShortcutHintsHost } from './hosts/ShortcutHintsHost';
import { LEFT_SIDEBAR_DEFAULT_PCT } from '@renderer/features/sidebar';
import { LeftSidebar, TaskSwitcherOverlay } from '@renderer/features/sidebar/views';
import { GoToHost, PaletteHost } from '@renderer/features/palette/views';
import { DeleteTaskHost, TaskSettingsHost } from '@renderer/features/tasks/views';
import {
  AdoSetupHost,
  DeleteProjectHost,
  NewProjectHost,
  ProjectSettingsHost,
} from '@renderer/features/projects/views';
import { CommitGraphHost } from '@renderer/features/git/views';
import { RemoteControlHost } from '@renderer/features/terminal/views';
import { MainContent } from './MainContent';
import { ActiveTaskInspector } from './ActiveTaskInspector';
import { OrchestratorAccessPrompt } from '@renderer/features/control/views';
import { useSettings } from '@renderer/state/settings';
import { ClaudeUpdateHost } from '@renderer/features/claudeUpdate/views';
import { WhatsNewHost } from '@renderer/features/notifications/views';
import { useProjects, selectActiveTask } from '@renderer/state/projects';
import { storage } from '@renderer/platform';
import {
  INSPECTOR_MAX_PCT,
  inspectorMinSize,
  layout,
  sidebarMinSize,
  useLayout,
} from './layout/layoutStore';
import { LEFT_SIDEBAR_MAX_PCT, MAIN_MIN_PX } from './layout/shellFit';

/** The shell group's panels; the task sidebar mounts only with an active task.
 *  Its id stays "changes": the shell's autosave keys the saved sizes by panel
 *  id, so a new id would forget every saved layout. */
const SHELL_PANELS = ['sidebar', 'main'];
const SHELL_PANELS_TASK = ['sidebar', 'main', 'changes'];

/** The task sidebar's share of the window (%) before anyone has set one. */
const INSPECTOR_DEFAULT_PCT = 26;

export function App() {
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const sidebarCollapsed = useSettings((s) => s.sidebarCollapsed);
  const taskSidebarCollapsed = useSettings((s) => s.taskSidebarCollapsed);

  const { refs, actions } = layout;
  const sidebarMotion = useLayout((s) => s.motion);
  const leftHold = useLayout((s) => s.leftHold);
  const motionPhase = useLayout((s) => s.motionPhase);
  const sidebarAnimating = useLayout((s) => s.sidebarAnimating);
  const taskSidebarAnimating = useLayout((s) => s.taskSidebarAnimating);
  const sidebarMinPx = useLayout(sidebarMinSize);
  const inspectorMinPx = useLayout(inspectorMinSize);
  // Only the id: the task's own updates (its token stats) re-render what shows it, not the shell.
  const activeTaskId = useProjects((s) => selectActiveTask(s)?.id ?? null);

  // The left sidebar shows its collapsed rail once its panel is there: while
  // the task sidebar's motion collapses or restores it, it keeps its
  // full content through the ease, so collapsing switches after it and
  // restoring before it, not on the ease's first frame.
  const sidebarRail = sidebarCollapsed && !(motionPhase === 'easing' && sidebarAnimating);
  // The task sidebar shows its rail once it has closed and until it opens.
  const taskRailed = taskSidebarCollapsed && !sidebarMotion;

  const sidebarPct = sidebarCollapsed ? 0 : LEFT_SIDEBAR_DEFAULT_PCT;
  const inspectorPct = taskSidebarCollapsed ? 0 : INSPECTOR_DEFAULT_PCT;

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      // The task sidebar's narrow ⇄ expanded ease, for every panel it moves.
      style={
        motionPhase
          ? ({
              '--panel-ease': `${panelEaseMs(EXPAND_EASE_MS)}ms`,
              '--panel-curve': 'var(--ease-calm)',
            } as React.CSSProperties)
          : undefined
      }
    >
      <ResizablePanelGroup
        orientation="horizontal"
        className="flex-1"
        autoSaveId="shell"
        groupRef={refs.shellGroup}
        storage={storage.byName}
        onLayoutChanged={actions.shellLayoutChanged}
        panelIds={activeTaskId ? SHELL_PANELS_TASK : SHELL_PANELS}
        defaultLayout={
          activeTaskId
            ? {
                sidebar: sidebarPct,
                main: 100 - sidebarPct - inspectorPct,
                changes: inspectorPct,
              }
            : { sidebar: sidebarPct, main: 100 - sidebarPct }
        }
      >
        <ResizablePanel
          id="sidebar"
          panelRef={refs.sidebarPanel}
          animate={sidebarAnimating}
          defaultSize={`${LEFT_SIDEBAR_DEFAULT_PCT}%`}
          minSize={sidebarMinPx}
          maxSize={`${LEFT_SIDEBAR_MAX_PCT}%`}
          collapsible
          collapsedSize={RAIL_PX}
          onCollapse={actions.sidebarCollapsed}
          onExpand={actions.sidebarExpanded}
        >
          {/* Crossing between its rail and its content in an ease, held at
              its open width and faded (`leftHold`). */}
          <HeldFrame held={leftHold} railed={sidebarRail} bodyRef={refs.sidebarBody}>
            <ErrorBoundary area="The sidebar">
              <LeftSidebar collapsed={sidebarRail} onTabsMinWidth={actions.setSidebarTabsPx} />
            </ErrorBoundary>
          </HeldFrame>
        </ResizablePanel>
        <ResizableHandle />

        <ResizablePanel
          id="main"
          animate={sidebarAnimating || taskSidebarAnimating}
          minSize={MAIN_MIN_PX}
        >
          <ErrorBoundary area="This view" resetKey={activeTaskId ?? activeProjectId}>
            <MainContent />
          </ErrorBoundary>
        </ResizablePanel>

        {activeTaskId && (
          <>
            <ResizableHandle />
            <ResizablePanel
              id="changes"
              panelRef={refs.inspectorPanel}
              animate={taskSidebarAnimating}
              defaultSize={`${INSPECTOR_DEFAULT_PCT}%`}
              // Never narrower than its view tabs' labels, once measured.
              minSize={inspectorMinPx}
              maxSize={`${INSPECTOR_MAX_PCT}%`}
              collapsible
              collapsedSize={RAIL_PX}
              onCollapse={actions.inspectorCollapsed}
              onExpand={actions.inspectorExpanded}
            >
              {/* Collapsed, it shows its rail once it has closed and until it
                  opens (`railed`), the rest mounted out of sight; Monaco and
                  xterm re-lay out once shown. */}
              {/* Held at its width while it eases (`sidebarMotion`), clipped
                  here (the panel itself would scroll); its content doesn't
                  fade, its rail fades in as it comes. Against the right: the
                  panel's left edge is the one that moves, so the list stays
                  where it is and the editor comes out from under the edge. */}
              <HeldFrame
                held={sidebarMotion && { width: sidebarMotion.width }}
                anchor="end"
                railed={taskRailed}
                bodyRef={refs.inspectorBody}
              >
                <ErrorBoundary key={activeTaskId} area="The task sidebar">
                  <ActiveTaskInspector railed={taskRailed} />
                </ErrorBoundary>
              </HeldFrame>
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>

      <NewProjectHost />
      <NewTaskHost />
      <AdoSetupHost />
      <OrchestratorAccessPrompt />
      <TaskSettingsHost />
      <ProjectSettingsHost />
      <PaletteHost />
      <GoToHost />
      <TaskSwitcherOverlay />
      <SettingsHost />
      <DeleteTaskHost />
      <DeleteProjectHost />
      <RemoteControlHost />
      <CommitGraphHost />

      {/* After every other modal, so a confirm shows over the one that asked. */}
      <ConfirmHost />
      <ClaudeUpdateHost />
      <WhatsNewHost />
      <ToastHost />
      <ShortcutHintsHost />
    </div>
  );
}
