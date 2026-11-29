import React, { useState } from 'react';
import { ChevronDown, RefreshCw, Play, Square, Loader2 } from 'lucide-react';
import { cn } from '@renderer/lib';
import { DrawerBar, IconButton } from '@renderer/ui/components';
import { PortsPanel } from './PortsPanel';
import { startAllServices, stopAllServices } from './store';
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
    void startAllServices(taskId).finally(() => setStartingAll(false));
  };

  const stopAll = () => {
    if (stoppingAll) return;
    setStoppingAll(true);
    void stopAllServices(taskId).finally(() => setStoppingAll(false));
  };

  return (
    <div
      className={cn(
        'ports-drawer-enter flex h-full flex-col',
        collapsed && 'border-t border-edge/8',
      )}
    >
      {collapsed ? (
        <DrawerBar
          label={LABEL}
          status={status}
          signal={state.anyRunning ? 'live' : null}
          onExpand={onExpand}
        />
      ) : (
        <div className="ports-header flex items-center h-10 shrink-0 border-t border-edge/8">
          <span className="ports-label ml-3 text-xs font-semibold uppercase tracking-widest text-ink">
            {LABEL}
          </span>
          <span className="ports-status type-caption ml-2 tabular-nums">{status}</span>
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
                <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />
              ) : (
                <Play size={14} strokeWidth={1.8} />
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
                <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />
              ) : (
                <Square size={14} strokeWidth={1.8} />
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
              size={14}
              strokeWidth={1.8}
              className={state.refreshing ? 'animate-spin' : ''}
            />
          </IconButton>
          <IconButton size="sm" title="Collapse" onClick={onCollapse} className="mr-1">
            <ChevronDown size={14} strokeWidth={1.8} />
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
