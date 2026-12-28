import React from 'react';
import {
  Column,
  ColumnHandle,
  Columns,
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
import { LivePagesHost } from '@renderer/features/conversation/views';
import { LeftSidebar, TaskSwitcherOverlay } from '@renderer/features/sidebar/views';
import { GoToHost, PaletteHost } from '@renderer/features/palette/views';
import { DeleteTaskHost, MoveTaskHost, TaskSettingsHost } from '@renderer/features/tasks/views';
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
import { ClaudeUpdateHost } from '@renderer/features/claudeUpdate/views';
import { WhatsNewHost } from '@renderer/features/notifications/views';
import { useProjects, selectActiveTask } from '@renderer/state/projects';
import { layout, useLayout } from './layout/layoutStore';
import type { ShellSide } from './layout/shellModel';

/** What a sidebar's column takes from the layout, and its handle asks of it. */
function useSidebarColumn(side: ShellSide) {
  const { actions } = layout;
  const railed = useLayout((s) => (side === 'left' ? s.shown.leftRailed : s.shown.inspectorRailed));
  return {
    size: useLayout((s) => s.shown[side] ?? RAIL_PX),
    minSize: useLayout((s) => s.reach[side].least),
    maxSize: useLayout((s) => s.reach[side].most),
    collapsed: railed,
    collapsedSize: RAIL_PX,
    animate: useLayout((s) => s.motionPhase === 'easing'),
    onSizeChange: (px: number) => actions.resizeSidebar(side, px),
    onSizeCommit: actions.resizeEnded,
    onSizeCancel: actions.resizeCancelled,
    onCollapsedChange: (collapsed: boolean) => actions.foldSidebar(side, collapsed),
    onReset: () => actions.resetSidebar(side),
  };
}

/** The shell's row. Its contents come as elements, so a drag's every width
 *  renders the columns and not what they hold. */
function ShellColumns({
  sidebar,
  main,
  inspector,
}: {
  sidebar: React.ReactNode;
  main: React.ReactNode;
  /** Null without a task. */
  inspector: React.ReactNode;
}) {
  const left = useSidebarColumn('left');
  const right = useSidebarColumn('inspector');
  return (
    <Columns className="flex-1">
      <Column id="sidebar" {...left}>
        {sidebar}
      </Column>
      <ColumnHandle column="sidebar" />
      <Column id="main" animate={left.animate}>
        {main}
      </Column>
      {inspector && <ColumnHandle column="changes" />}
      {inspector && (
        <Column id="changes" {...right}>
          {inspector}
        </Column>
      )}
    </Columns>
  );
}

export function App() {
  const activeProjectId = useProjects((s) => s.activeProjectId);

  const { refs, actions } = layout;
  const sidebarMotion = useLayout((s) => s.motion);
  const leftHold = useLayout((s) => s.leftHold);
  const moving = useLayout((s) => s.motionPhase !== null);
  // Only the id: the task's own updates (its token stats) re-render what shows it, not the shell.
  const activeTaskId = useProjects((s) => selectActiveTask(s)?.id ?? null);

  // The left sidebar shows its rail once it is there: an ease that collapses
  // or restores it keeps its full content through, so collapsing switches
  // after it and restoring before it, not on the ease's first frame.
  const sidebarRail = useLayout((s) => s.shown.leftRailed && !s.leftHold);
  // The task sidebar shows its rail once it has closed and until it opens.
  const taskRailed = useLayout((s) => s.shown.inspectorRailed && !s.motion);

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      // The planned motion's ease, for every panel it moves.
      style={
        moving
          ? ({
              '--panel-ease': `${panelEaseMs(EXPAND_EASE_MS)}ms`,
              '--panel-curve': 'var(--ease-calm)',
            } as React.CSSProperties)
          : undefined
      }
    >
      <ShellColumns
        sidebar={
          // Crossing between its rail and its content in an ease, held at its
          // open width and faded (`leftHold`).
          <HeldFrame held={leftHold} railed={sidebarRail}>
            <ErrorBoundary area="The sidebar">
              <LeftSidebar collapsed={sidebarRail} onTabsMinWidth={actions.setSidebarTabsPx} />
            </ErrorBoundary>
          </HeldFrame>
        }
        main={
          <ErrorBoundary area="This view" resetKey={activeTaskId ?? activeProjectId}>
            <MainContent />
          </ErrorBoundary>
        }
        inspector={
          // Collapsed, it shows its rail once it has closed and until it opens
          // (`railed`), the rest mounted out of sight; Monaco and xterm re-lay
          // out once shown. Held at its width while it eases; its content
          // doesn't fade, its rail fades in as it comes. Against the right:
          // the column's left edge is the one that moves, so the list stays
          // where it is and the editor comes out from under the edge.
          activeTaskId && (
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
          )
        }
      />

      <LivePagesHost />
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
      <MoveTaskHost />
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
