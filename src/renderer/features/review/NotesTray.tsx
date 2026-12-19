import { useCallback, useMemo } from 'react';
import { Bot, MessageSquare, Send, Trash2, Undo2 } from 'lucide-react';
import { canPromote, isOnLines } from '@shared/diffComments';
import type { DiffComment } from '@shared/diffComments';
import { useCommentsStore, scopeLabel } from '@renderer/features/comments';
import { Button } from '@renderer/ui/primitives';
import { DetailSection } from '@renderer/ui/blocks';
import { IconButton, ListRow, TruncatedText } from '@renderer/ui/components';
import { groupByPath, trayNotes } from './outline';
import { useSectionOpen } from '@renderer/state/ui';
import { sendComments } from '@renderer/features/comments/browser';
import { lineLabel } from '@renderer/lib';
import { useSendAllAsk } from './sendAllAsk';

/**
 * The task's notes to the agent from every view, by file: To send (typed into the task's
 * prompt, never submitted), then Sent, folded. The Threads tab's Notes and the editor's
 * "n to send" both show it.
 */
export function NotesTray({
  taskId,
  onNavigate,
}: {
  taskId: string;
  /** Show a note where it was written (its view and file). */
  onNavigate: (scope: string, path: string, commentId: string) => void;
}) {
  const byFile = useCommentsStore((s) => s.byFile);
  const ownTask = useCommentsStore((s) => s.taskId === taskId);
  const toSend = useSectionOpen('notes.unsent', true);
  const sentOpen = useSectionOpen('notes.sent', false);
  const { unsent, sent } = useMemo(() => trayNotes(byFile), [byFile]);
  // Send notes (the palette's): Send all takes focus as the tray shows, or
  // at once in the one showing, the ref attached again as the ask changes.
  const asked = useSendAllAsk((s) => s.asked);
  const sendAll = useCallback(
    (el: HTMLButtonElement | null) => {
      if (!el || !asked) return;
      el.focus();
      useSendAllAsk.setState({ asked: false });
    },
    [asked],
  );
  if (!ownTask || unsent.length + sent.length === 0) {
    return <p className="type-caption px-2.5 pt-2">No notes yet.</p>;
  }
  const send = (ids: string[]) => void sendComments(taskId, ids);

  return (
    <div>
      {unsent.length > 0 && (
        <DetailSection
          title="To send"
          summary={String(unsent.length)}
          collapsible
          {...toSend}
          action={
            <Button
              ref={sendAll}
              size="sm"
              variant="secondary"
              onClick={() => send(unsent.map((c) => c.id))}
            >
              <Send size={14} strokeWidth={1.8} />
              Send all
            </Button>
          }
        >
          <NoteGroups notes={unsent} onSend={(id) => send([id])} onNavigate={onNavigate} />
        </DetailSection>
      )}
      {sent.length > 0 && (
        <DetailSection title="Sent" summary={String(sent.length)} collapsible {...sentOpen}>
          <NoteGroups notes={sent} onNavigate={onNavigate} />
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => useCommentsStore.getState().clearSent()}
            >
              Clear sent
            </Button>
          </div>
        </DetailSection>
      )}
    </div>
  );
}

function NoteGroups({
  notes,
  onSend,
  onNavigate,
}: {
  notes: DiffComment[];
  /** Unsent notes: send one. Without it (sent ones), put one back in the next send. */
  onSend?: (id: string) => void;
  onNavigate: (scope: string, path: string, commentId: string) => void;
}) {
  return groupByPath(notes).map(([path, list]) => (
    <div key={path} className="grid gap-px">
      <h4 className="type-subheading px-2.5 pt-1">
        <TruncatedText text={path} />
      </h4>
      {list.map((c) => (
        <NoteRow key={c.id} note={c} onSend={onSend} onNavigate={onNavigate} />
      ))}
    </div>
  ));
}

function NoteRow({
  note: c,
  onSend,
  onNavigate,
}: {
  note: DiffComment;
  onSend?: (id: string) => void;
  onNavigate: (scope: string, path: string, commentId: string) => void;
}) {
  const store = useCommentsStore.getState;
  const open = () => onNavigate(c.viewScope, c.filePath, c.id);
  return (
    <ListRow
      size="sm"
      dimmed={c.sent}
      leading={<Bot size={14} strokeWidth={1.8} />}
      description={`${isOnLines(c) ? lineLabel({ start: c.startLine, end: c.endLine }) : 'File'} · ${scopeLabel(c.viewScope)}`}
      trailing={
        <>
          {onSend ? (
            <IconButton size="sm" title="Send to agent" onClick={() => onSend(c.id)}>
              <Send size={14} strokeWidth={1.8} />
            </IconButton>
          ) : (
            <IconButton
              size="sm"
              title="Include in the next send"
              onClick={() => store().markUnsent(c.id)}
            >
              <Undo2 size={14} strokeWidth={1.8} />
            </IconButton>
          )}
          {canPromote(c) && (
            <IconButton
              size="sm"
              title="Make it a comment for the author"
              onClick={() => store().setKind(c.id, 'comment')}
            >
              <MessageSquare size={14} strokeWidth={1.8} />
            </IconButton>
          )}
          <IconButton
            size="sm"
            variant="destructive"
            title="Delete"
            onClick={() => store().remove(c.id)}
          >
            <Trash2 size={14} strokeWidth={1.8} />
          </IconButton>
        </>
      }
      labelButton={{ onClick: open }}
    >
      {c.text}
    </ListRow>
  );
}
