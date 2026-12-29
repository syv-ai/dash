import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  toRows,
  type ConversationEntry,
  type ConversationRow,
} from '@shared/conversation/transcript';
import { fullDay } from '@shared/time';
import { ErrorText, MessageScroller, MessageScrollerEarlier } from '@renderer/ui/primitives';
import { usePane } from '@renderer/state/keyboard';
import { useRuntime } from '@renderer/state/runtime';
import { cn } from '@renderer/lib';
import { isActive } from '@shared/activity';
import { dockIn, useDocks } from './dockStore';
import { showEarlier, useConversation } from './store';
import { attachDropped } from './draftStore';
import { Dock } from './Dock';
import { CONVERSATION_DOCK, focusDock } from './dockFocus';
import { ConversationRows } from './ConversationRows';
import { useDrawnRows } from './drawnRows';
import { FolderContext } from './FileLink';
import { NothingYet } from './NothingYet';
import { liveOf, useLive } from './liveStore';
import { SessionStrip } from './SessionStrip';
import { useWidgets } from './widgetStore';

/** Before the session has written its transcript. */
const NONE: readonly ConversationEntry[] = [];

/** The rows that are the first of their day, by id, and the day. One with no time of its own opens none. */
function dayStarts(rows: readonly ConversationRow[]): Map<string, string> {
  const starts = new Map<string, string>();
  let last = '';
  for (const { id, at } of rows) {
    if (at === null) continue;
    const day = new Date(at).toDateString();
    if (day !== last) starts.set(id, fullDay(at));
    last = day;
  }
  return starts;
}

/** Whether Claude is in a turn: its dock knows of an interrupt at once; elsewhere, what the session last said. */
function useIsLive(taskId: string): boolean {
  const busy = useDocks((s) => {
    const { dock } = dockIn(s, taskId);
    return dock?.kind === 'compose' ? dock.busy : null;
  });
  const active = useRuntime((s) => {
    const activity = s.taskActivity[taskId];
    return activity !== undefined && isActive(activity.state);
  });
  return busy ?? active;
}

/** Whether the task has a session: asleep or gone, it took its background tasks with it, and no line may say so. */
function useIsAwake(taskId: string): boolean {
  const dock = useDocks((s) => dockIn(s, taskId).dock?.kind);
  const state = useRuntime((s) => s.taskActivity[taskId]?.state);
  if (dock === undefined || dock === 'starting') return state !== undefined && state !== 'stopped';
  return dock !== 'detached';
}

/**
 * Enter held down does one thing: what it opened or brought back (the box with a
 * kept message, the next prompt) is under it before it is let go. Held with
 * Shift or Alt it goes on writing lines.
 */
function dropHeldEnter(e: KeyboardEvent) {
  if (e.key !== 'Enter' || !e.repeat) return;
  if (e.target instanceof HTMLTextAreaElement && (e.shiftKey || e.altKey)) return;
  // A button is pressed by the key itself, with no handler of its own to stop.
  e.preventDefault();
  e.stopPropagation();
}

/** The conversation in a task's session, in place of its terminal. `cwd` is the task's folder, which paths are shown from. */
export function ConversationPane({ taskId, cwd }: { taskId: string; cwd: string }) {
  const { page, error } = useConversation(taskId);
  const entries = page?.entries;
  const start = page?.start;
  const hasEarlier = start !== undefined && start > 0;
  const rows = useMemo(() => toRows(entries ?? [], hasEarlier), [entries, hasEarlier]);

  const drawn = useDrawnRows(rows);
  const isWidgetLarge = useWidgets((s) => s.large !== null);
  const days = useMemo(() => dayStarts(rows), [rows]);
  const isLive = useIsLive(taskId);
  const isAwake = useIsAwake(taskId);
  const isWriting = useLive((s) => liveOf(s, taskId).outline.length > 0);

  /** Files are held over it. */
  const [isDropping, setIsDropping] = useState(false);
  const drop = {
    onDragOver: (e: DragEvent) => {
      // A sidebar row's drag passes over it.
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      setIsDropping(true);
    },
    onDragLeave: ({ currentTarget, relatedTarget }: DragEvent) => {
      if (!currentTarget.contains(relatedTarget as Node | null)) setIsDropping(false);
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      setIsDropping(false);
      attachDropped(taskId, cwd, e.dataTransfer.files);
      focusDock(dock.current);
    },
  };

  const dock = useRef<HTMLDivElement>(null);
  const pane = usePane({
    id: 'agent',
    kind: 'agentTerminal',
    // The message box, or what Claude asks; while it attaches, what stands in their place.
    focus: () => focusDock(dock.current),
  });

  return (
    <div
      {...pane}
      {...drop}
      className={cn(
        pane.className,
        'conversation-pane relative flex h-full flex-col transition-shadow',
        isDropping && 'ring-2 ring-btn/30 ring-inset',
      )}
    >
      <FolderContext value={cwd}>
        <MessageScroller
          label="Conversation"
          isGrowing={isWriting}
          onJump={() => focusDock(dock.current)}
          // A widget open large is drawn by its row.
          onEnd={isWidgetLarge ? undefined : drawn.drawFewer}
          className="conversation-column conversation-flow pt-4 pb-7 select-text"
          above={
            <div className="conversation-column flex flex-col">
              {error && <ErrorText>The conversation can&apos;t be read: {error}</ErrorText>}
              {(drawn.from > 0 || hasEarlier) && (
                <MessageScrollerEarlier
                  undrawn={drawn.from}
                  onNear={drawn.drawEarlier}
                  onPress={() => void showEarlier(taskId)}
                >
                  Show earlier messages
                </MessageScrollerEarlier>
              )}
              {page !== undefined && rows.length === 0 && !isWriting && (
                <NothingYet taskId={taskId} />
              )}
            </div>
          }
        >
          {page !== undefined && (
            <ConversationRows
              taskId={taskId}
              cwd={cwd}
              entries={entries ?? NONE}
              rows={rows}
              from={drawn.from}
              days={days}
              isLive={isLive}
              isAwake={isAwake}
            />
          )}
        </MessageScroller>
      </FolderContext>
      <div
        ref={dock}
        {...CONVERSATION_DOCK}
        onKeyDownCapture={dropHeldEnter}
        className="scrollbar-thin-beside shrink-0"
      >
        <div className="conversation-column">
          {/* A box's edge is where a message's highlight ends, so the words in both line up. */}
          <div className="-mx-3">
            <Dock taskId={taskId} cwd={cwd} />
          </div>
          <SessionStrip taskId={taskId} onLeave={() => focusDock(dock.current)} />
        </div>
      </div>
    </div>
  );
}
