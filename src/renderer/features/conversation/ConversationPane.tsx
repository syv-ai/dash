import { useMemo, useRef } from 'react';
import { MessagesSquare } from 'lucide-react';
import { toRows, type ConversationEntry, type ConversationRow } from '@shared/conversation';
import { fullDay } from '@shared/time';
import { Button, EmptyState, ErrorText, MessageScroller } from '@renderer/ui/primitives';
import { usePane } from '@renderer/state/keyboard';
import { useRuntime } from '@renderer/state/runtime';
import { cn } from '@renderer/lib';
import { isActive } from '@shared/activity';
import { useDocks } from './dockStore';
import { showEarlier, useConversation } from './store';
import { Dock } from './Dock';
import { focusDock } from './dockFocus';
import { ConversationRows } from './ConversationRows';
import { FolderContext } from './FileLink';
import { liveOf, useLive } from './liveStore';
import { SubagentStrip } from './SubagentStrip';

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
    const dock = s.docks[taskId];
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
  const dock = useDocks((s) => s.docks[taskId]?.kind);
  const state = useRuntime((s) => s.taskActivity[taskId]?.state);
  if (dock === undefined || dock === 'starting') return state !== undefined && state !== 'stopped';
  return dock !== 'detached';
}

/** The conversation in a task's session, in place of its terminal. `cwd` is the task's folder, which paths are shown from. */
export function ConversationPane({ taskId, cwd }: { taskId: string; cwd: string }) {
  const { page, error } = useConversation(taskId);
  const entries = page?.entries;
  const start = page?.start;
  const hasEarlier = start !== undefined && start > 0;
  const rows = useMemo(() => toRows(entries ?? [], hasEarlier), [entries, hasEarlier]);

  const days = useMemo(() => dayStarts(rows), [rows]);
  const isLive = useIsLive(taskId);
  const isAwake = useIsAwake(taskId);
  const isWriting = useLive((s) => liveOf(s, taskId).outline.length > 0);

  const dock = useRef<HTMLDivElement>(null);
  const pane = usePane({
    id: 'agent',
    kind: 'agentTerminal',
    // The message box, or what Claude asks; neither is there while it attaches.
    focus: () => focusDock(dock.current),
  });

  return (
    <div
      {...pane}
      className={cn(pane.className, '@container/conversation relative flex h-full flex-col')}
    >
      <FolderContext value={cwd}>
        <MessageScroller
          label="Conversation"
          isGrowing={isWriting}
          onJump={() => focusDock(dock.current)}
          className="conversation-column conversation-flow pt-4 pb-7 select-text"
          above={
            <div className="conversation-column flex flex-col">
              {error && <ErrorText>The conversation can&apos;t be read: {error}</ErrorText>}
              {hasEarlier && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-4 self-center"
                  onClick={() => void showEarlier(taskId)}
                >
                  Show earlier messages
                </Button>
              )}
              {page !== undefined && rows.length === 0 && !isWriting && (
                <EmptyState
                  icon={<MessagesSquare size={14} strokeWidth={1.8} />}
                  title="Nothing said yet"
                  description="What you and Claude say shows here."
                />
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
              days={days}
              isLive={isLive}
              isAwake={isAwake}
            />
          )}
        </MessageScroller>
      </FolderContext>
      <div ref={dock} className="scrollbar-thin-beside flex max-h-2/3 shrink-0 flex-col">
        <div className="conversation-column flex min-h-0 flex-col">
          <Dock taskId={taskId} cwd={cwd} />
          <SubagentStrip taskId={taskId} />
        </div>
      </div>
    </div>
  );
}
