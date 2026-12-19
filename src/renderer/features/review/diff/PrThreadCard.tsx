import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Bot, CircleCheck, Reply, RotateCcw } from 'lucide-react';
import type { DiffComment } from '@shared/diffComments';
import type { PrReviewThread } from '@shared/pr';
import { replyAnchor } from '@shared/diffComments';
import { useCommentsStore } from '@renderer/features/comments';
import { Composer } from '../DraftActions';
import { threadHeadline, threadPlace, threadTally } from '../outline';
import {
  Avatar,
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  TextLink,
  Tooltip,
} from '@renderer/ui/primitives';
import { DisclosureButton, IconButton } from '@renderer/ui/components';
import { CommentInputBar } from '@renderer/features/comments/views';
import { zoneStop } from '@renderer/features/editor';
import { DraftComment, PostedComment } from './PrComment';
import type { PrThreadContext } from './usePrThreadContext';
import type { RovingRow } from '@renderer/ui/hooks';

const EMPTY: DiffComment[] = [];

/**
 * One PR review thread, the same card under its line in the editor and in
 * the Threads tab: a header (fold, status, where, Ask agent), then its
 * posted comments, the task's draft replies (marked not posted), a reply
 * box, and Reply / Resolve. Folded, it shows who started it, its first line
 * and how many replies follow, and a Reply that opens it on the reply box.
 * Reply is always there: disabled, saying why, while no task owns drafts.
 */
export function PrThreadCard({
  thread,
  context,
  defaultOpen,
  elevated = false,
  showLocation = false,
  onOpenLocation,
  row,
  fold,
  stop,
}: {
  thread: PrReviewThread;
  context: PrThreadContext;
  /** Open on first render; a resolved thread usually starts folded. */
  defaultOpen: boolean;
  /** Drawn over the code: the floating shadow. */
  elevated?: boolean;
  /** Listed off the code: the header names its file and line. */
  showLocation?: boolean;
  /** Opens its file at its line, from the named place (a thread on a line). */
  onOpenLocation?: () => void;
  /** A row of a roving list (Threads): the fold is the row. */
  row?: RovingRow;
  /** The fold held by its list, whose keys turn it too; absent, the card's own. */
  fold?: { open: boolean; onOpenChange: (open: boolean) => void };
  /** Under its line in the editor: the line its zone sits after, where the arrows stop on its fold. */
  stop?: number;
}) {
  const { draftScope, replyBlocked, postReply, mentions } = context;
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const open = fold ? fold.open : ownOpen;
  const setOpen = fold ? fold.onOpenChange : setOwnOpen;
  const [replying, setReplying] = useState(false);
  const drafts = useCommentsStore(
    useShallow((s) =>
      // By thread, across files: a reply's own path doesn't matter (an agent
      // may give a slightly different one), only the thread it answers.
      draftScope
        ? Object.values(s.byFile)
            .flat()
            .filter((c) => c.replyTo === thread.id && c.viewScope === draftScope)
        : EMPTY,
    ),
  );
  const first = thread.comments[0];

  const addReply = (text: string) => {
    if (!draftScope) return;
    useCommentsStore.getState().addComment({
      ...replyAnchor(thread),
      text,
      viewScope: draftScope,
      replyTo: thread.id,
      kind: 'comment',
    });
    setReplying(false);
  };

  /** Open the card on its reply box (the folded header's Reply). */
  const startReply = () => {
    setOpen(true);
    setReplying(true);
  };

  const author = first?.author ?? 'ghost';
  const place = showLocation ? threadPlace(thread).name : null;
  const tally = [threadTally(thread, drafts.length), place].filter(Boolean).join(' · ');
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <Card elevated={elevated} padding="none" aria-label={`Thread by ${author}`}>
        <header className="flex min-w-0 items-start gap-1.5 p-1.5">
          <DisclosureButton {...row} {...(stop !== undefined && zoneStop(stop))}>
            {open ? (
              <span className="flex h-7 items-center">
                <ThreadStatus resolved={thread.resolved} />
              </span>
            ) : (
              <span className="flex min-w-0 flex-1 items-start gap-2.5 pb-1">
                <span className="flex h-7 items-center">
                  <Avatar name={author} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex h-7 min-w-0 items-center gap-2">
                    <span className="type-heading min-w-0 truncate">{author}</span>
                    {tally && <span className="type-caption truncate tabular-nums">{tally}</span>}
                  </span>
                  <span className="type-body line-clamp-2 wrap-break-word">
                    {threadHeadline(thread) || '(no text)'}
                  </span>
                </span>
              </span>
            )}
          </DisclosureButton>
          {open && place && (
            // A link names the path in its own tooltip.
            <Tooltip content={onOpenLocation ? null : thread.path}>
              <span className="type-caption flex h-8 min-w-0 items-center truncate-control">
                {onOpenLocation ? (
                  <TextLink truncate title={`Open ${thread.path} there`} onClick={onOpenLocation}>
                    {place}
                  </TextLink>
                ) : (
                  place
                )}
              </span>
            </Tooltip>
          )}
          {!open && (
            <IconButton
              size="sm"
              className="mt-1"
              title="Reply"
              description={replyBlocked ?? 'Open the thread and write a reply'}
              disabled={!!replyBlocked}
              onClick={startReply}
            >
              <Reply size={14} strokeWidth={1.8} />
            </IconButton>
          )}
          <IconButton
            size="sm"
            className="mt-1"
            title="Ask agent"
            description="Type this thread into the task's prompt"
            onClick={() => context.ask(thread)}
          >
            <Bot size={14} strokeWidth={1.8} />
          </IconButton>
        </header>
        <CollapsibleContent lazy>
          <div className="grid gap-4 border-t border-line px-4 pt-3.5 pb-3">
            {thread.comments.map((c) => (
              <PostedComment key={c.id} comment={c} context={context} />
            ))}
            {drafts.map((d) => (
              <div key={d.id} className="rounded-lg border border-line bg-well p-3">
                <DraftComment draft={d} postReply={postReply} mentions={mentions} />
              </div>
            ))}
            {replying && (
              <Composer>
                <CommentInputBar
                  lineRange={null}
                  initialText=""
                  placeholder="Reply… (@ to mention)"
                  submitLabel="Save draft"
                  mentions={mentions}
                  onSubmit={addReply}
                  onCancel={() => setReplying(false)}
                />
              </Composer>
            )}
            <footer className="flex flex-wrap items-center gap-1.5">
              {!replying && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabledReason={replyBlocked}
                  onClick={() => setReplying(true)}
                >
                  <Reply size={14} strokeWidth={1.8} />
                  Reply
                </Button>
              )}
              <span className="flex-1" />
              {thread.resolved ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => context.setResolved(thread, false)}
                >
                  <RotateCcw size={14} strokeWidth={1.8} />
                  Reactivate
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => context.setResolved(thread, true)}
                >
                  <CircleCheck size={14} strokeWidth={1.8} />
                  Resolve
                </Button>
              )}
            </footer>
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

/** Open or Resolved, in words with its icon: neutral, as every non-agent state. */
function ThreadStatus({ resolved }: { resolved: boolean }) {
  return resolved ? (
    <span className="type-label inline-flex items-center gap-1">
      <CircleCheck size={14} strokeWidth={1.8} className="text-icon" />
      Resolved
    </span>
  ) : (
    <span className="type-label">Open thread</span>
  );
}
