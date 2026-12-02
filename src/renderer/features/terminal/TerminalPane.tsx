import React, { useRef, useState, useCallback } from 'react';
import { Loader2, PlugZap } from 'lucide-react';
import { sessionRegistry } from './engine/SessionRegistry';
import { carriesFiles, droppedPathsText } from './engine/dropPaths';
import { useAgentPaneHost } from './engine/useXtermHost';
import type { PermissionMode } from '@shared/types';
import { TerminalSearch } from './TerminalSearch';
import { TerminalResizeVeil } from './TerminalResizeVeil';
import { cn, os } from '@renderer/lib';
import { ipc } from '@renderer/platform';
import { Button, Card } from '@renderer/ui/primitives';
import resumingMark from '@renderer/assets/marks/resuming.svg';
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
      className={cn(
        'relative h-full w-full transition-shadow',
        isDragOver && 'ring-2 ring-inset ring-btn/30',
      )}
      onDragOver={(e) => {
        if (!carriesFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const paths = Array.from(e.dataTransfer.files).map((f) => ipc().getPathForFile(f));
        const text = droppedPathsText(paths, os);
        if (text) sessionRegistry.get(id)?.paste(text);
      }}
    >
      <div ref={containerRef} className="terminal-container w-full h-full" />
      <TerminalResizeVeil id={id} />
      {showSearch && searchAddon && (
        <TerminalSearch searchAddon={searchAddon} onClose={() => setShowSearch(false)} />
      )}
      <Overlay open={restarting} background={terminalBg} passThrough>
        <div className="flex flex-col items-center gap-4">
          <img src={resumingMark} alt="" className="size-16 animate-pulse opacity-60" />
          <span className="text-base font-medium text-ink-3">Resuming your session...</span>
        </div>
      </Overlay>
      <Overlay open={!!detached?.reconnecting} background={terminalBg}>
        <div className="flex items-center gap-2">
          <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
          <span className="text-sm text-ink-2">Reconnecting…</span>
        </div>
      </Overlay>
      <Overlay open={!!detached && !detached.reconnecting} background={terminalBg}>
        <Card className="max-w-90">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-9 items-center justify-center rounded-lg bg-hover text-icon">
              <PlugZap size={16} strokeWidth={1.8} />
            </div>
            <div>
              <p className="type-heading">{card.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-2">{card.body}</p>
            </div>
            <Button size="sm" onClick={reattach}>
              {card.action}
            </Button>
            {!cancelled && (
              <p className="type-caption leading-relaxed">
                Inside the pane: <kbd>←</kbd> on an empty prompt opens agent view, <kbd>Esc</kbd>{' '}
                leaves it, <kbd>Ctrl+Z</kbd> detaches.
              </p>
            )}
          </div>
        </Card>
      </Overlay>
      <Overlay open={isDragOver} tone="veil">
        <div className="rounded-lg bg-select px-4 py-2 text-sm font-medium text-ink">
          Drop files to paste paths
        </div>
      </Overlay>
    </div>
  );
}
