import React, { useRef, useState, useCallback } from 'react';
import { Loader2, PlugZap } from 'lucide-react';
import { sessionRegistry } from './engine/SessionRegistry';
import { droppedPathsText } from './engine/dropPaths';
import { useAgentPaneHost } from './engine/useXtermHost';
import type { PermissionMode } from '@shared/types';
import { TerminalSearch } from './TerminalSearch';
import { TerminalResizeVeil } from './TerminalResizeVeil';
import { Button } from '@renderer/ui/primitives';
import { Overlay } from '@renderer/ui/components';

/** The card over an agent pane with no session: its client exited, or its start was cancelled. */
const DETACHED_CARD = {
  title: 'Detached from session',
  body: 'The session keeps running under Claude Code. Re-attach to pick up where it is, with a recap of what happened meanwhile.',
  action: 'Re-attach',
};
const CANCELLED_CARD = {
  title: "The session didn't start",
  body: 'Its start was cancelled before the session came up. Start it again to pick up the task.',
  action: 'Start',
};

interface TerminalPaneProps {
  id: string;
  cwd: string;
  permissionMode?: PermissionMode;
  terminalBg?: string;
}

export function TerminalPane({ id, cwd, permissionMode, terminalBg }: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const { restarting, detached, searchAddon, showSearch, setShowSearch } = useAgentPaneHost(
    containerRef,
    { id, cwd, permissionMode },
  );

  // Re-attach after a detach, and the fresh start after a cancelled one: the same attach.
  const reattach = useCallback(() => {
    void sessionRegistry.get(id)?.reattach();
  }, [id]);
  const cancelled = detached?.reason === 'cancelled';
  const card = cancelled ? CANCELLED_CARD : DETACHED_CARD;

  return (
    <div
      className={`w-full h-full relative transition-shadow ${
        isDragOver ? 'ring-2 ring-inset ring-primary/30' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const { electronAPI } = window;
        const paths = Array.from(e.dataTransfer.files).map((f) => electronAPI.getPathForFile(f));
        const text = droppedPathsText(paths, electronAPI.getPlatform());
        if (text) sessionRegistry.get(id)?.paste(text);
      }}
    >
      <div ref={containerRef} className="terminal-container w-full h-full" />
      <TerminalResizeVeil id={id} />
      {showSearch && searchAddon && (
        <TerminalSearch searchAddon={searchAddon} onClose={() => setShowSearch(false)} />
      )}
      <Overlay open={restarting} background={terminalBg} passThrough className="flex-col gap-4">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 512 512"
          className="w-16 h-16 opacity-60 animate-pulse"
        >
          <defs>
            <linearGradient id="restart-bg" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0a0a0a" />
              <stop offset="100%" stopColor="#1a1a2e" />
            </linearGradient>
            <linearGradient id="restart-dash" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#00ff88" />
              <stop offset="100%" stopColor="#00cc6a" />
            </linearGradient>
          </defs>
          <rect width="512" height="512" rx="108" fill="url(#restart-bg)" />
          <rect x="136" y="240" width="240" height="36" rx="18" fill="url(#restart-dash)" />
          <rect x="396" y="232" width="4" height="52" rx="2" fill="#00ff88" opacity="0.7" />
        </svg>
        <span className="text-base dark:text-neutral-400 text-neutral-500 font-medium">
          Resuming your session...
        </span>
      </Overlay>
      <Overlay open={!!detached?.reconnecting} background={terminalBg} className="gap-2">
        <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
        <span className="text-sm text-muted-foreground">Reconnecting…</span>
      </Overlay>
      <Overlay open={!!detached && !detached.reconnecting} background={terminalBg}>
        <div
          className="flex flex-col items-center gap-3 px-8 py-6 rounded-2xl border border-border/40 text-center max-w-[360px]"
          style={{ background: 'hsl(var(--surface-2))' }}
        >
          <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-accent/80 text-icon">
            <PlugZap size={16} strokeWidth={1.8} />
          </div>
          <div>
            <p className="text-base font-medium text-foreground">{card.title}</p>
            <p className="text-sm text-muted-foreground leading-relaxed mt-1">{card.body}</p>
          </div>
          <Button size="sm" onClick={reattach}>
            {card.action}
          </Button>
          {!cancelled && (
            <p className="text-xs text-muted-fade-60 leading-relaxed">
              Inside the pane: <kbd>←</kbd> on an empty prompt opens agent view, <kbd>Esc</kbd>{' '}
              leaves it, <kbd>Ctrl+Z</kbd> detaches.
            </p>
          )}
        </div>
      </Overlay>
      <Overlay open={isDragOver} tone="veil">
        <div className="px-4 py-2 rounded-lg bg-primary/15 text-primary text-sm font-medium">
          Drop files to paste paths
        </div>
      </Overlay>
    </div>
  );
}
