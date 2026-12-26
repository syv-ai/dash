import { useMemo } from 'react';
import { MessagesSquare } from 'lucide-react';
import { toRows } from '@shared/conversation';
import { Button, EmptyState, ErrorText } from '@renderer/ui/primitives';
import { useFollowEnd } from '@renderer/ui/hooks';
import { showEarlier, useConversation } from './store';
import { SessionNow } from './SessionNow';
import { ConversationRowView } from './ConversationRowView';

/** The conversation in a task's session, to read. `cwd` is the task's folder, which paths are shown from. */
export function ConversationPane({ taskId, cwd }: { taskId: string; cwd: string }) {
  const { page, error } = useConversation(taskId);
  const entries = page?.entries;
  const start = page?.start;
  const hasEarlier = start !== undefined && start > 0;
  const rows = useMemo(() => toRows(entries ?? [], hasEarlier), [entries, hasEarlier]);

  const { scroller, content, onScroll } = useFollowEnd(start);

  return (
    <div className="flex h-full flex-col">
      <div
        ref={scroller}
        aria-label="Conversation"
        className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto"
        onScroll={onScroll}
      >
        <div
          ref={content}
          className="mx-auto flex max-w-3xl flex-col gap-3 px-6 pt-3 pb-7 select-text"
        >
          {error && <ErrorText>The conversation can&apos;t be read: {error}</ErrorText>}
          {hasEarlier && (
            <Button
              variant="ghost"
              size="sm"
              className="self-center"
              onClick={() => void showEarlier(taskId)}
            >
              Show earlier messages
            </Button>
          )}
          {rows.map((row) => (
            <ConversationRowView key={row.id} row={row} cwd={cwd} />
          ))}
          {page !== undefined && rows.length === 0 && (
            <EmptyState
              icon={<MessagesSquare size={14} strokeWidth={1.8} />}
              title="Nothing said yet"
              description="What you and Claude say in the terminal shows here."
            />
          )}
        </div>
      </div>
      <SessionNow taskId={taskId} />
    </div>
  );
}
