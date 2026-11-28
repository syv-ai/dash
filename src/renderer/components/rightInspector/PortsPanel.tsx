import React, { useState } from 'react';
import { ExternalLink, Play, Square, ScrollText, Loader2 } from 'lucide-react';
import type { TaskPort, PortLiveness } from '../../../shared/types';
import { Tooltip } from '../ui/Tooltip';
import { cn } from '@renderer/lib';
import { IconButton, ListRow } from '@renderer/ui';

interface PortsPanelProps {
  taskId: string;
  ports: TaskPort[];
  liveness: Record<number, PortLiveness>;
  serviceStates: Record<string, { ownedTabId: string | null }>;
}

const SOURCE_LABEL: Record<TaskPort['source'], string> = {
  fixed: 'Fixed port from .dash/ports.json',
  hash: 'Auto-allocated (deterministic hash)',
  override: 'Pinned via .dash/ports.local.json',
  probe: 'Auto-allocated (probed past collision)',
};

const STATE_DOT_CLASS: Record<PortLiveness, string> = {
  up: 'bg-[hsl(var(--git-added))] shadow-[0_0_6px_hsl(var(--git-added)/0.55)]',
  down: 'bg-foreground/25',
  unknown: 'bg-foreground/40 animate-pulse',
};

export function PortsPanel({ taskId, ports, liveness, serviceStates }: PortsPanelProps) {
  return (
    <ul className="flex flex-col gap-0.5 pl-2 pr-1 py-1.5">
      {ports.map((port) => (
        <PortRow
          key={port.id}
          taskId={taskId}
          port={port}
          state={liveness[port.hostPort] ?? 'unknown'}
          owned={Boolean(serviceStates[port.label]?.ownedTabId)}
        />
      ))}
    </ul>
  );
}

function PortRow({
  taskId,
  port,
  state,
  owned,
}: {
  taskId: string;
  port: TaskPort;
  state: PortLiveness;
  owned: boolean;
}) {
  const [busy, setBusy] = useState(false);
  // `owned` (Dash spawned this service and its PTY is alive) is authoritative —
  // a running service shows as up and offers Stop even before the liveness
  // probe confirms the port is listening (it may bind late, or on a port the
  // project didn't wire to the allocated one).
  const running = owned || state === 'up';
  const showStop = running;
  const showRun = !running && Boolean(port.runCommand);
  const showLogs = owned || Boolean(port.logsCommand);

  const runStop = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (showStop) await window.electronAPI.portsServiceStop(taskId, port);
      else await window.electronAPI.portsServiceStart(taskId, port);
    } finally {
      setBusy(false);
    }
  };

  const dotClass = running
    ? STATE_DOT_CLASS.up
    : state === 'unknown'
      ? STATE_DOT_CLASS.unknown
      : STATE_DOT_CLASS.down;
  const statusText =
    state === 'up'
      ? 'listening'
      : owned
        ? 'running'
        : state === 'down'
          ? 'not listening'
          : 'checking…';
  const url = `http://localhost:${port.hostPort}`;
  const tooltip = `${port.label} · ${SOURCE_LABEL[port.source]}${
    port.envVar ? ` · $${port.envVar}` : ''
  } · ${statusText}`;

  const openUrl = () => void window.electronAPI.portsOpenUrl(port.hostPort);
  // The row opens the port; its actions are buttons of their own, so their
  // clicks and keys stop short of it.
  const own = (act: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    act();
  };

  return (
    <li>
      <ListRow
        as="div"
        role="button"
        tabIndex={0}
        size="sm"
        className="gap-1.5 pr-0.5 pl-1.5"
        onClick={openUrl}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openUrl();
          }
        }}
        onContextMenu={(e) => {
          // The label copies the URL; an action button keeps its own menu.
          if ((e.target as Element).closest('button')) return;
          e.preventDefault();
          void window.electronAPI.clipboardWriteText(e.shiftKey ? String(port.hostPort) : url);
        }}
        leading={<span className={cn('size-1.5 shrink-0 rounded-full', dotClass)} aria-hidden />}
        trailing={
          <>
            <span className="text-xs text-muted-foreground tabular-nums">:{port.hostPort}</span>
            {(showRun || showStop) && (
              <IconButton
                size="sm"
                variant={showStop ? 'destructive' : 'default'}
                title={showStop ? `Stop ${port.label}` : `Run: ${port.runCommand}`}
                disabled={busy}
                onClick={own(() => void runStop())}
              >
                {busy ? (
                  <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />
                ) : showStop ? (
                  <Square size={14} strokeWidth={1.8} />
                ) : (
                  <Play size={14} strokeWidth={1.8} />
                )}
              </IconButton>
            )}
            {showLogs && (
              <IconButton
                size="sm"
                title={owned ? 'Show service terminal' : `Logs: ${port.logsCommand}`}
                onClick={own(() => void window.electronAPI.portsServiceLogs(taskId, port))}
              >
                <ScrollText size={14} strokeWidth={1.8} />
              </IconButton>
            )}
            <IconButton size="sm" title="Open in browser" onClick={own(openUrl)}>
              <ExternalLink size={14} strokeWidth={1.8} />
            </IconButton>
          </>
        }
      >
        <Tooltip content={tooltip}>
          <span className="truncate text-sm text-foreground">{port.label}</span>
        </Tooltip>
      </ListRow>
    </li>
  );
}
