import React, { useRef, useState, useCallback } from 'react';
import { Loader2, PlugZap } from 'lucide-react';
import { sessionRegistry } from './engine/SessionRegistry';
import { carriesFiles, droppedPathsText } from './engine/dropPaths';
import type { DetachedInfo } from './engine/sessionRuns';
import { useAgentPaneHost } from './engine/useXtermHost';
import type { ITheme } from '@xterm/xterm';
import { TerminalSearch } from './TerminalSearch';
import { TerminalResizeVeil } from './TerminalResizeVeil';
import { cn, os } from '@renderer/lib';
import { ipc } from '@renderer/platform';
import { usePane } from '@renderer/state/keyboard';
import { agentPane } from './panes';
import { useRuntime } from '@renderer/state/runtime';
import { Button, ErrorText, Kbd } from '@renderer/ui/primitives';
import resumingMark from '@renderer/assets/marks/resuming.svg';
import { Overlay } from '@renderer/ui/components';
import { PaneCard } from './PaneCard';

/** The card over an agent pane with no session: its client exited, its session stopped, or its start was cancelled. */
const DETACHED_CARD = {
  title: 'Detached from session',
  body: 'The session keeps running under Claude Code. Re-attach to pick up where it is, with a recap of what happened meanwhile.',
  action: 'Re-attach',
};
const STOPPED_CARD = {
  title: 'The session is stopped',
  body: 'Re-attach to start it again.',
  action: 'Re-attach',
};
const RESTARTING_CARD = {
  title: 'The session is still restarting',
  body: 'It takes longer than usual. Re-attach to wait for it in the terminal.',
  action: 'Re-attach',
};
const CANCELLED_CARD = {
  title: "The session didn't start",
  body: 'Its start was cancelled before the session came up. Start it again to pick up the task.',
  action: 'Start',
};

function cardOf(detached: DetachedInfo | null, stopped: boolean) {
  if (detached?.reason === 'cancelled') return CANCELLED_CARD;
  if (detached?.pending) return RESTARTING_CARD;
  return stopped ? STOPPED_CARD : DETACHED_CARD;
}

interface TerminalPaneProps {
  id: string;
  cwd: string;
  /** The xterm theme in use: the overlays take its background, the find bar
   *  its marks. Left out, the session's own palette as it is now. */
  terminalTheme?: ITheme;
  /** Its attach takes the keyboard. Default true; false where the focus tracker decides (a task's own agent). */
  autoFocus?: boolean;
}

export function TerminalPane({ id, cwd, terminalTheme, autoFocus = true }: TerminalPaneProps) {
  const theme = terminalTheme ?? sessionRegistry.get(id)?.palette;
  const terminalBg = terminalTheme?.background || undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const { restarting, detached, searchAddon, showSearch, setShowSearch } = useAgentPaneHost(
    containerRef,
    { id, cwd, autoFocus },
  );

  // Re-attach after a detach, and the fresh start after a cancelled one: the same attach.
  const reattach = useCallback(() => {
    void sessionRegistry.get(id)?.reattach();
  }, [id]);
  const failure = detached?.failure;
  const state = useRuntime((s) => s.taskActivity[id]?.state);
  // A session started outside Dash has no state either, but it runs: only a failed start says otherwise.
  const stopped = state === 'stopped' || (!state && !!failure);
  const card = cardOf(detached, stopped);
  const pane = usePane(agentPane(() => sessionRegistry.get(id)));

  return (
    <div
      {...pane}
      className={cn(
        pane.className,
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
      {showSearch && searchAddon && theme && (
        <TerminalSearch
          searchAddon={searchAddon}
          theme={theme}
          onClose={() => setShowSearch(false)}
        />
      )}
      <Overlay open={restarting} background={terminalBg} passThrough>
        <div className="flex flex-col items-center gap-4">
          <img src={resumingMark} alt="" className="size-16 animate-pulse opacity-60" />
          <span className="type-body">Resuming your session...</span>
        </div>
      </Overlay>
      <Overlay open={!!detached?.reconnecting} background={terminalBg}>
        <div className="flex items-center gap-2">
          <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
          <span className="type-body">Reconnecting…</span>
        </div>
      </Overlay>
      <Overlay open={!!detached && !detached.reconnecting} background={terminalBg}>
        <PaneCard
          icon={<PlugZap size={16} strokeWidth={1.8} />}
          title={card.title}
          body={card.body}
        >
          <Button size="sm" onClick={reattach}>
            {card.action}
          </Button>
          {failure && (
            <div className="type-caption leading-relaxed">
              <ErrorText>It didn&apos;t restart: {failure}</ErrorText>
            </div>
          )}
          {card === DETACHED_CARD && (
            <p className="type-caption leading-relaxed">
              Inside the pane: <Kbd>←</Kbd> on an empty prompt opens agent view, <Kbd>Esc</Kbd>{' '}
              leaves it, <Kbd>Ctrl+Z</Kbd> detaches.
            </p>
          )}
        </PaneCard>
      </Overlay>
      <Overlay open={isDragOver} tone="veil">
        <div className="type-body rounded-lg bg-select px-4 py-2">Drop files to paste paths</div>
      </Overlay>
    </div>
  );
}
