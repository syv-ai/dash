import React, { useRef, useState } from 'react';
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
  panelEaseMs,
  type PanelImperativeHandle,
} from '@renderer/ui/primitives';
import { clock, storage } from '@renderer/platform';
import { PortsDrawer } from './PortsDrawer';
import { usePortsState } from './usePortsState';

interface PortsDrawerWrapperProps {
  taskId: string | null;
  collapsed: boolean;
  onCollapse: () => void;
  onExpand: () => void;
  children: React.ReactNode;
}

/** Panel height (% of the split) when the Services list is collapsed — the
 *  header bar fills this. Tuned to roughly match the terminal drawer's bar. */
const COLLAPSED_SIZE = '5%';

/**
 * The right inspector's content over the Services drawer, a collapsible
 * `Panel` whose size persists (`autoSaveId`). Plain children when the task
 * declares no ports, so there is no empty drawer.
 */
export function PortsDrawerWrapper({
  taskId,
  collapsed,
  onCollapse,
  onExpand,
  children,
}: PortsDrawerWrapperProps) {
  const state = usePortsState(taskId);
  const panelRef = useRef<PanelImperativeHandle>(null);
  const [animating, setAnimating] = useState(false);

  if (!taskId || !state.hasContent) {
    return <>{children}</>;
  }

  return (
    <ResizablePanelGroup orientation="vertical" autoSaveId="ports-split" storage={storage.byName}>
      <ResizablePanel id="ports-content" minSize="0%" className="min-h-0">
        {children}
      </ResizablePanel>
      {/* Stays live while collapsed so the bar can be dragged back open. */}
      <ResizableHandle />
      <ResizablePanel
        id="ports-list"
        panelRef={panelRef}
        animate={animating}
        defaultSize={collapsed ? COLLAPSED_SIZE : '32%'}
        minSize="14%"
        collapsible
        collapsedSize={COLLAPSED_SIZE}
        onCollapse={() => {
          onCollapse();
          clock.after(panelEaseMs(), () => setAnimating(false));
        }}
        onExpand={() => {
          onExpand();
          clock.after(panelEaseMs(), () => setAnimating(false));
        }}
      >
        <PortsDrawer
          taskId={taskId}
          state={state}
          collapsed={collapsed}
          onCollapse={() => {
            setAnimating(true);
            panelRef.current?.collapse();
          }}
          onExpand={() => {
            setAnimating(true);
            panelRef.current?.expand();
          }}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
