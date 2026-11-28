import React, { useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Play, Square, Loader2 } from 'lucide-react';
import { Button, IconButton } from '@renderer/ui';
import { PortsPanel } from './PortsPanel';
import type { PortsState } from './usePortsState';

interface PortsDrawerProps {
  taskId: string;
  state: PortsState;
  collapsed: boolean;
  onCollapse: () => void;
  onExpand: () => void;
}

const LABEL = 'SERVICES';

export function PortsDrawer({ taskId, state, collapsed, onCollapse, onExpand }: PortsDrawerProps) {
  const status = `${state.livenessSummary.up}/${state.livenessSummary.total} up`;
  const [startingAll, setStartingAll] = useState(false);
  const [stoppingAll, setStoppingAll] = useState(false);

  const runAll = () => {
    if (startingAll) return;
    setStartingAll(true);
    void window.electronAPI.portsServiceStartAll(taskId).finally(() => setStartingAll(false));
  };

  const stopAll = () => {
    if (stoppingAll) return;
    setStoppingAll(true);
    void window.electronAPI.portsServiceStopAll(taskId).finally(() => setStoppingAll(false));
  };

  return (
    <div className="flex flex-col h-full ports-drawer-enter">
      {collapsed ? (
        <Button
          variant="ghost"
          onClick={onExpand}
          className="h-full w-full justify-start gap-2 rounded-none border-t border-edge/8 px-4 font-normal text-fg-fade-80 hover:bg-edge/4 hover:text-foreground"
        >
          <span className="text-xs font-semibold uppercase tracking-[0.08em]">{LABEL}</span>
          <span className="text-xs tabular-nums text-muted-fade-80">{status}</span>
          {state.anyRunning && (
            // A running service is a steady state — solid green, no pulse.
            <span className="w-1.5 h-1.5 rounded-full bg-[hsl(var(--git-added))] shadow-[0_0_6px_hsl(var(--git-added)/0.55)]" />
          )}
          <ChevronUp size={12} strokeWidth={1.8} className="ml-auto text-icon" />
        </Button>
      ) : (
        <div className="ports-header flex items-center h-10 shrink-0 border-t border-edge/8">
          <span className="ports-label ml-3 text-xs font-semibold uppercase tracking-[0.08em] text-foreground">
            {LABEL}
          </span>
          <span className="ports-status ml-2 text-xs tabular-nums text-muted-fade-80">
            {status}
          </span>
          <div className="flex-1" />
          {state.anyRunnable && (
            <IconButton
              size="sm"
              title="Run all services"
              onClick={runAll}
              disabled={state.allRunnableUp || startingAll}
              className="mr-1"
            >
              {startingAll ? (
                <Loader2 size={11} strokeWidth={2} className="animate-spin" />
              ) : (
                <Play size={11} strokeWidth={2} />
              )}
            </IconButton>
          )}
          {state.anyRunnable && (
            <IconButton
              size="sm"
              variant="destructive"
              title="Stop all services"
              onClick={stopAll}
              disabled={!state.anyRunning || stoppingAll}
              className="mr-1"
            >
              {stoppingAll ? (
                <Loader2 size={11} strokeWidth={2} className="animate-spin" />
              ) : (
                <Square size={11} strokeWidth={2} />
              )}
            </IconButton>
          )}
          <IconButton
            size="sm"
            title="Re-allocate from .dash/ports.json"
            onClick={() => {
              void state.refresh();
            }}
            disabled={state.refreshing}
            className="mr-1"
          >
            <RefreshCw
              size={11}
              strokeWidth={2}
              className={state.refreshing ? 'animate-spin' : ''}
            />
          </IconButton>
          <IconButton size="sm" title="Collapse" onClick={onCollapse} className="mr-1">
            <ChevronDown size={12} strokeWidth={2} />
          </IconButton>
        </div>
      )}
      {/* Scrolling list fills the resizable panel below the header; the panel
          itself governs the section's height (drag to resize, collapse to the
          bar above), matching the terminal drawer. */}
      {!collapsed && (
        <div className="scrollbar-thin-hover flex-1 min-h-0 overflow-y-auto">
          <PortsPanel
            taskId={taskId}
            ports={state.ports}
            liveness={state.liveness}
            serviceStates={state.serviceStates}
          />
        </div>
      )}
    </div>
  );
}
