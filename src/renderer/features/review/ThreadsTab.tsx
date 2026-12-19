import { useMemo, useState, type ReactNode } from 'react';
import { focus } from '@renderer/state/keyboard';
import { useRovingList, type RovingRow } from '@renderer/ui/hooks';
import { threadKey, threadNodes } from './threadList';
import { Pencil, Reply } from 'lucide-react';
import type { DiffComment } from '@shared/diffComments';
import type { PrReview, PrReviewComment, PrReviewThread } from '@shared/pr';
import { isPendingComment, useReviewSession } from './reviewSession';
import { CommentInputBar, DraftBadge } from '@renderer/features/comments/views';
import { editorPaneId, openFileAt, useEditorTabs } from '@renderer/features/editor';
import { CommentFrame, DraftComment, PostedComment } from './diff/PrComment';
import { PrThreadCard } from './diff/PrThreadCard';
import { isInlineThread } from './diff/prViewPolicy';
import { usePrThreadContext, type PrThreadContext } from './diff/usePrThreadContext';
import { Avatar, Button, Card, TextLink } from '@renderer/ui/primitives';
import { DetailSection } from '@renderer/ui/blocks';
import { Markdown } from '@renderer/ui/components';
import { Composer } from './DraftActions';
import { threadGroups, draftPlace, threadRange, type ThreadItem } from './outline';
import { useSectionOpen } from '@renderer/state/ui';

type Navigate = (scope: string, path: string, commentId: string) => void;

/**
 * The Threads tab's Threads: every exchange with the author, each a thread
 * card (a lone comment is a thread of one). General (the PR's conversation,
 * with reactions and Reply, and the review's summary while it is a draft),
 * Unresolved (open threads, on the code or off it, with the person's draft
 * threads among them by file and line) and
 * Resolved (folded). A thread's card is the one drawn under its line
 * (`PrThreadCard`), its draft replies inside it.
 */
export function ThreadsTab({
  review,
  taskId,
  projectId,
  cwd,
  draftScope,
  comments,
  summary,
  onNavigate,
}: {
  review: PrReview;
  taskId: string;
  projectId: string;
  cwd: string;
  draftScope: string | null;
  /** The person's comments and replies for this PR (`reviewComments`). */
  comments: DiffComment[];
  /** The review's summary as drafted; '' with none. */
  summary: string;
  onNavigate: Navigate;
}) {
  const groups = useMemo(() => threadGroups(review.threads, comments), [review, comments]);
  const general = useSectionOpen('threads.general', false);
  const unresolved = useSectionOpen('threads.unresolved', true);
  const resolved = useSectionOpen('threads.resolved', false);
  const context = usePrThreadContext({ review, projectId, cwd, taskId, draftScope });
  // The threads on show, one list across both sections.
  const listed = useMemo(
    () => [
      ...(unresolved.open ? groups.unresolved : []),
      ...(resolved.open ? groups.resolved : []),
    ],
    [groups, unresolved.open, resolved.open],
  );
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const unfold = (key: string, open: boolean) =>
    setUnfolded((was) => {
      const next = new Set(was);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  const nodes = useMemo(() => threadNodes(listed, unfolded), [listed, unfolded]);
  // Space shows a thread where it sits (in the editor, its card under its
  // line), Enter goes there too, kept as Enter keeps a file; a thread with
  // no line only folds, which the list's keys do for it.
  const show = (item: ThreadItem, into: boolean) => {
    if (item.kind === 'draft') {
      onNavigate(item.draft.viewScope, item.draft.filePath, item.draft.id);
      if (into) {
        const group = useEditorTabs.getState().layouts[taskId]?.focused ?? 0;
        focus.enter(editorPaneId(group));
      }
      return;
    }
    const { thread } = item;
    if (!isInlineThread(thread) || thread.line === null) return;
    openFileAt(
      thread.path,
      threadRange({ ...thread, line: thread.line }),
      into ? { focus: true } : undefined,
    );
  };
  const roving = useRovingList({
    nodes,
    selectedIndex: -1,
    onToggle: (i) => {
      const key = nodes[i]!.key;
      unfold(key, !unfolded.has(key));
    },
    onShow: (i) => show(listed[i]!, false),
    onOpen: (i) => show(listed[i]!, true),
  });
  const row = (item: ThreadItem): ThreadRow => {
    const key = threadKey(item);
    return {
      row: roving.rowProps(key),
      fold: { open: unfolded.has(key), onOpenChange: (open) => unfold(key, open) },
    };
  };
  if (!context) return null;
  const generalCount = review.conversation.length + (summary ? 1 : 0);
  if (generalCount + groups.unresolved.length + groups.resolved.length === 0) {
    return <p className="type-caption px-2.5 pt-2">No threads yet.</p>;
  }
  return (
    <div ref={roving.listRef} onKeyDown={roving.onKeyDown}>
      {generalCount > 0 && (
        <DetailSection title="General" summary={String(generalCount)} collapsible {...general}>
          <Cards>
            {summary && <SummaryCard text={summary} />}
            {review.conversation.map((c) => (
              <GeneralCard key={c.id} comment={c} context={context} />
            ))}
          </Cards>
        </DetailSection>
      )}
      {groups.unresolved.length > 0 && (
        <DetailSection
          title="Unresolved"
          summary={String(groups.unresolved.length)}
          collapsible
          {...unresolved}
        >
          <ThreadItems
            items={groups.unresolved}
            context={context}
            onNavigate={onNavigate}
            row={row}
          />
        </DetailSection>
      )}
      {groups.resolved.length > 0 && (
        <DetailSection
          title="Resolved"
          summary={String(groups.resolved.length)}
          collapsible
          {...resolved}
        >
          <ThreadItems
            items={groups.resolved}
            context={context}
            onNavigate={onNavigate}
            row={row}
          />
        </DetailSection>
      )}
    </div>
  );
}

/** The tab's cards, a column with room between them. */
function Cards({ children }: { children: ReactNode }) {
  return <div className="grid gap-2.5 px-2.5 pt-1 pb-3">{children}</div>;
}

/** A list of the tab's threads (posted ones with their draft replies, draft
 *  threads) as its cards; Finish review lists what posts with it too. */
/** A thread card as a row of the Threads list, and its fold, which the list's keys turn too. */
interface ThreadRow {
  row: RovingRow;
  fold: { open: boolean; onOpenChange: (open: boolean) => void };
}

export function ThreadItems({
  items,
  context,
  onNavigate,
  onOpened,
  row,
}: {
  items: ThreadItem[];
  context: PrThreadContext;
  onNavigate: Navigate;
  /** Each card's row in the Threads list; absent: the cards stand alone (Finish review). */
  row?: (item: ThreadItem) => ThreadRow;
  /** After a posted thread's place opened in the editor (Finish review
   *  closes then, as it does on `onNavigate`). */
  onOpened?: () => void;
}) {
  return (
    <Cards>
      {items.map((i) =>
        i.kind === 'posted' ? (
          <PostedThreadCard
            key={i.thread.id}
            thread={i.thread}
            context={context}
            onOpened={onOpened}
            row={row?.(i)}
          />
        ) : (
          <DraftThreadCard
            key={i.draft.id}
            row={row?.(i)}
            comment={i.draft}
            mentions={context.mentions}
            prHead={context.review.head}
            onNavigate={onNavigate}
          />
        ),
      )}
    </Cards>
  );
}

/** A thread's card, folded to start, naming where it sits; one on a line
 *  opens its file there (expanding the sidebar). The card lists its draft
 *  replies. */
function PostedThreadCard({
  thread,
  context,
  onOpened,
  row,
}: {
  thread: PrReviewThread;
  context: PrThreadContext;
  onOpened?: () => void;
  row?: ThreadRow;
}) {
  const line = isInlineThread(thread) ? thread.line : null;
  return (
    <PrThreadCard
      thread={thread}
      context={context}
      defaultOpen={false}
      row={row?.row}
      fold={row?.fold}
      showLocation
      onOpenLocation={
        line === null
          ? undefined
          : () => {
              openFileAt(thread.path, threadRange({ ...thread, line }));
              onOpened?.();
            }
      }
    />
  );
}

/** A draft thread, the person's (or the agent's), which the review will
 *  start: its one entry, the draft comment, where it sits (opens it there)
 *  and its text. */
function DraftThreadCard({
  comment: c,
  mentions,
  prHead,
  onNavigate,
  row,
}: {
  comment: DiffComment;
  mentions: readonly string[];
  /** The PR's head as loaded: a draft written on an older one shows as moved. */
  prHead: string;
  onNavigate: Navigate;
  /** Its row in the Threads list: the place is the row. */
  row?: ThreadRow;
}) {
  const place = draftPlace(c);
  return (
    <Card>
      <DraftComment
        draft={c}
        mentions={mentions}
        prHead={prHead}
        place={
          <span className="min-w-0 truncate-control">
            <TextLink
              truncate
              title={c.filePath}
              row={row?.row}
              onClick={() => onNavigate(c.viewScope, c.filePath, c.id)}
            >
              {place.name}
            </TextLink>
          </span>
        }
      />
    </Card>
  );
}

/**
 * A general comment, the PR's conversation: the comment and a Reply that
 * opens a composer (`@` mentions) whose Post reply posts at once —
 * no draft, not part of Finish review. A reply posting shows at the
 * conversation's end; a refused one leaves the composer with its text.
 */
function GeneralCard({ comment, context }: { comment: PrReviewComment; context: PrThreadContext }) {
  const [replying, setReplying] = useState(false);
  const posting = useReviewSession((s) => !!s.posting[comment.id]);
  const pending = isPendingComment(comment);
  const post = async (text: string) => {
    if (await context.replyGeneral(comment, text)) setReplying(false);
  };
  return (
    <Card>
      <div className="grid gap-3">
        <PostedComment comment={comment} context={context} />
        {replying ? (
          <Composer>
            <CommentInputBar
              lineRange={null}
              initialText=""
              placeholder="Reply… (@ to mention)"
              submitLabel="Post reply"
              mentions={context.mentions}
              busy={posting}
              onSubmit={(text) => void post(text)}
              onCancel={() => setReplying(false)}
            />
          </Composer>
        ) : (
          !pending && (
            <footer className="flex">
              <Button variant="secondary" size="sm" onClick={() => setReplying(true)}>
                <Reply size={14} strokeWidth={1.8} />
                Reply
              </Button>
            </footer>
          )
        )}
      </div>
    </Card>
  );
}

/** The review's summary while it is a draft: it posts with the review, as a
 *  general comment. Written in Finish review… (the column's footer). */
function SummaryCard({ text }: { text: string }) {
  return (
    <Card>
      <CommentFrame
        avatar={<Avatar name="You" icon={Pencil} />}
        name="Review summary"
        badge={<DraftBadge />}
      >
        <Markdown text={text} />
      </CommentFrame>
    </Card>
  );
}
