import { type CSSProperties, type ReactNode, type RefObject } from 'react';
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
  type PanelImperativeHandle,
} from '@renderer/ui/primitives';
import { TerminalTabs } from './TerminalTabs';
import { cn } from '@renderer/lib';
import { storage } from '@renderer/platform';

interface ShellDrawerWrapperProps {
  taskId: string;
  cwd: string;
  collapsed: boolean;
  label?: string;
  /** The terminal palette's background, for the drawer's sheet. */
  terminalBg?: string;
  panelRef: RefObject<PanelImperativeHandle | null>;
  animating: boolean;
  onAnimate: () => void;
  onCollapse: () => void;
  onExpand: () => void;
  children: ReactNode;
}

/** The drawer's height when collapsed: the 8px gap above its sheet plus the
 *  tab bar. Pixels, so it doesn't drift with the window height. */
const COLLAPSED_PX = 44;
const MIN_PX = 120;
const DEFAULT_PCT = 40;

/** Opens the drawer, if it is shut, to the size it had, or to its default when
 *  it has none (collapsed since launch). Eases only if the caller set its
 *  `animate`. */
export function expandShellDrawer(panel: PanelImperativeHandle) {
  // Its height too: just out from behind the rail it launched on, the library
  // has not laid the group out yet, and calls every panel open until it has.
  if (!panel.isCollapsed() && panel.getSize().inPixels > COLLAPSED_PX) return;
  panel.expand();
  if (panel.getSize().inPixels <= MIN_PX) panel.resize(`${DEFAULT_PCT}%`);
}

/**
 * The task sidebar's vertical split: `children` on top, the task's terminals
 * below on their own sheet, resizable and collapsible down to the tab bar.
 * The split persists.
 */
export function ShellDrawerWrapper({
  taskId,
  cwd,
  collapsed,
  label,
  terminalBg,
  panelRef,
  animating,
  onAnimate,
  onCollapse,
  onExpand,
  children,
}: ShellDrawerWrapperProps) {
  const drawerPct = collapsed ? 0 : DEFAULT_PCT;

  return (
    <div className="h-full">
      <ResizablePanelGroup
        orientation="vertical"
        autoSaveId="task-terminal"
        storage={storage.byName}
        defaultLayout={{ 'task-content': 100 - drawerPct, 'task-terminal': drawerPct }}
      >
        <ResizablePanel id="task-content" minSize="15%">
          {children}
        </ResizablePanel>
        {/* Stays live while collapsed so the bar can be dragged back open. */}
        <ResizableHandle />
        <ResizablePanel
          id="task-terminal"
          panelRef={panelRef}
          animate={animating}
          defaultSize={`${DEFAULT_PCT}%`}
          minSize={MIN_PX}
          collapsible
          collapsedSize={COLLAPSED_PX}
          onCollapse={onCollapse}
          onExpand={onExpand}
        >
          <div className="h-full pt-2">
            <div
              className={cn(
                'h-full overflow-hidden rounded-xl border border-line',
                terminalBg ? 'bg-(--sheet-bg)' : 'bg-well',
              )}
              style={{ '--sheet-bg': terminalBg } as CSSProperties}
            >
              <TerminalTabs
                key={taskId}
                taskId={taskId}
                cwd={cwd}
                collapsed={collapsed}
                label={label}
                onCollapse={() => {
                  onAnimate();
                  panelRef.current?.collapse();
                }}
                onExpand={() => {
                  const panel = panelRef.current;
                  if (!panel) return;
                  onAnimate();
                  expandShellDrawer(panel);
                }}
              />
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
