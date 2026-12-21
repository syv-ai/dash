import { useMemo, useRef, useState, type RefObject } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import type { DiffComment } from '@shared/diffComments';
import type { PrReview, PrVerdict, PrWriteError } from '@shared/pr';
import { prScope } from '@shared/prScope';
import { useReviewSession } from './reviewSession';
import { useTaskReview } from './diff/useTaskReview';
import { usePrThreadContext } from './diff/usePrThreadContext';
import { MovedBadge } from '@renderer/features/comments/views';
import {
  Button,
  TextLink,
  useModalClose,
  Select,
  Textarea,
  ErrorText,
} from '@renderer/ui/primitives';
import {
  CopyButton,
  DetailItem,
  DetailList,
  Dialog,
  DialogFooter,
  DialogHeader,
  Field,
  LineStats,
} from '@renderer/ui/blocks';
import { PrStateIcon } from './PrStateIcon';
import { ThreadItems } from './ThreadsTab';
import { ChecksRollupIcon } from './ChecksRollupIcon';
import {
  canPost,
  draftsLine,
  splitHeldBack,
  offeredVerdict,
  ownReviewLine,
  postingItems,
  postLabel,
  threadsLineShort,
  VERDICT_LABELS,
} from './finishReview';
import { providerName } from '@shared/types';
import { ciOfRead } from '@shared/pr';
import { diffTotals, writeErrorText } from './labels';
import { checksSummary, unreadChecksNote } from './outline';
import { Branch } from './ReviewHeader';
import { toast } from '@renderer/platform';
import { plural } from '@renderer/lib';

interface Props {
  review: PrReview;
  /** The project's git remote: where branch links point. */
  remote: string | null;
  projectId: string;
  cwd: string;
  taskId: string;
  /** The person's comments and replies for this PR: what posts. */
  comments: DiffComment[];
  /** The task's notes on this PR not yet sent: they stay local. */
  noteCount: number;
  /** Show a draft where it was written (closes the sheet). */
  onNavigate: (scope: string, path: string, commentId: string) => void;
  onClose: () => void;
}

const PR_STATE_LABELS: Record<PrReview['state'], string> = {
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
};

/**
 * Finish review: the one place a review posts. Left, what the review is, the verdict and
 * the summary (a stored draft the agent may have written); right, every thread it posts
 * in, as the Threads tab draws them. Nothing posts from the keyboard.
 */
/** Why a submit kept comments as drafts, by what it held back. */
function heldBackWhy(moved: boolean, offPr: boolean): string {
  const why = [
    moved &&
      'Some were written on an older version of the PR, so their lines may be other code now: check the ones marked "PR moved".',
    offPr && "Some are on files this PR doesn't change any more: move or delete them.",
  ].filter(Boolean);
  return `${why.join(' ')} Then post again.`;
}

export function FinishReviewSheet(props: Props) {
  // Read when a close is asked for, which can come before a re-render.
  const posting = useRef(false);
  return (
    <Dialog size="wide" onClose={props.onClose} canClose={() => !posting.current}>
      <Sheet {...props} posting={posting} />
    </Dialog>
  );
}

function Sheet({
  review,
  remote,
  projectId,
  cwd,
  taskId,
  comments,
  noteCount,
  onNavigate,
  posting,
}: Props & { posting: RefObject<boolean> }) {
  const close = useModalClose();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<PrVerdict>('comment');
  const verdict = offeredVerdict(review.verdicts, picked);
  const { summary, setSummary } = useTaskReview(taskId, review);
  const body = summary?.body ?? '';
  const [error, setError] = useState<{ error: PrWriteError; posted: number } | null>(null);
  // What Submit holds back doesn't count: line comments written on an older
  // head, and comments on a whole file the PR doesn't change.
  const {
    posting: postingDrafts,
    moved,
    offPr,
  } = useMemo(() => splitHeldBack(comments, review), [comments, review]);
  const heldBack = moved.length + offPr.length;
  const toPost = { comments: postingDrafts.length, summary: body, verdict };
  const forge = providerName(review.provider);
  const items = useMemo(() => postingItems(review.threads, comments), [review, comments]);
  const context = usePrThreadContext({
    review,
    projectId,
    cwd,
    taskId,
    draftScope: prScope(review.provider, review.number),
  });

  async function post() {
    posting.current = true;
    setBusy(true);
    setError(null);
    const r = await useReviewSession
      .getState()
      .submit(projectId, cwd, taskId, review, verdict, body);
    posting.current = false;
    setBusy(false);
    if (r.ok && r.heldBack) {
      const n = r.heldBack;
      // With nothing else to post, the review posted nothing at all.
      const nothing = !r.posted && verdict === 'comment' && !body.trim();
      toast.warning(
        `${nothing ? 'Nothing was posted' : 'Review posted'}. Kept ${plural(n, 'comment')} as drafts`,
        { description: heldBackWhy(moved.length > 0, offPr.length > 0) },
      );
      close();
    } else if (r.ok) {
      toast.success('Review posted');
      close();
    } else {
      setError({ error: r.error, posted: r.posted ?? 0 });
    }
  }

  const totals = diffTotals(review.files);
  const ci = ciOfRead(review.checks, review.checksIncomplete);
  const checks = checksSummary(review.checks, review.checksIncomplete);

  return (
    <>
      <DialogHeader title={`Finish review of PR #${review.number}`} closeDisabled={busy} />
      <div className="flex min-h-0 flex-1">
        {/* A column whose Summary takes the height left, its bottom edge on
            the threads pane's. */}
        <div className="scrollbar-thin-hover flex w-90 shrink-0 flex-col gap-5 overflow-y-auto px-5 pt-1">
          <DetailList>
            <DetailItem label="Pull request">
              <TextLink href={review.url} title={{ title: review.title, body: `Open on ${forge}` }}>
                <span className="tabular-nums">#{review.number}</span> {review.title}
              </TextLink>
            </DetailItem>
            <DetailItem label="State">
              <span className="inline-flex items-center gap-1.5">
                {/* Its state is written beside it. */}
                <PrStateIcon state={review.state} aria-hidden />
                {PR_STATE_LABELS[review.state]}
              </span>
            </DetailItem>
            <DetailItem label="Author">
              {review.authorUrl ? (
                <TextLink href={review.authorUrl} title={`${review.author}'s profile`}>
                  {review.author}
                </TextLink>
              ) : (
                review.author
              )}
            </DetailItem>
            <DetailItem label="Branches">
              <Branch remote={remote} name={review.baseRef} /> ←{' '}
              <Branch remote={remote} name={review.headRef} />
            </DetailItem>
            <DetailItem
              label="Checks"
              title={unreadChecksNote(review.checks, review.checksIncomplete) ?? undefined}
            >
              {ci ? (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <ChecksRollupIcon ci={ci} />
                  {checks}
                </span>
              ) : (
                'None'
              )}
            </DetailItem>
            <DetailItem label="Changes">
              <span className="tabular-nums">
                {plural(totals.files, 'file')}
                {(totals.additions > 0 || totals.deletions > 0) && ', '}
                <LineStats add={totals.additions} del={totals.deletions} />
              </span>
            </DetailItem>
            <DetailItem label="Commits">
              <span className="tabular-nums">{review.commits}</span>
            </DetailItem>
            <DetailItem label="Your review">
              <span className="tabular-nums">{ownReviewLine(review.viewerReview, Date.now())}</span>
            </DetailItem>
            <DetailItem label="Threads">
              <span className="tabular-nums">{threadsLineShort(review.threads)}</span>
            </DetailItem>
            <DetailItem label="Drafts">
              <span className="tabular-nums">{draftsLine(postingDrafts)}</span>
            </DetailItem>
            {heldBack > 0 && (
              <DetailItem label="Held back">
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  {plural(heldBack, 'comment')}
                  {moved[0]?.commit && <MovedBadge from={moved[0].commit} />}
                  {offPr.length > 0 && <span className="type-caption">Not changed in this PR</span>}
                </span>
              </DetailItem>
            )}
            {noteCount > 0 && (
              <DetailItem label="Notes">
                <span className="tabular-nums">{noteCount} stay local</span>
              </DetailItem>
            )}
          </DetailList>
          {review.verdicts.length > 1 && (
            <Field label="Verdict">
              <Select
                value={verdict}
                onValueChange={setPicked}
                options={review.verdicts.map((v) => ({ value: v, label: VERDICT_LABELS[v] }))}
              />
            </Field>
          )}
          <Field
            label="Summary"
            fill
            className="min-h-40"
            hint={{
              title: 'Summary',
              body: `A comment on the whole PR, posted with the review on ${forge}.`,
            }}
            trailing={
              summary?.author === 'agent' && (
                <span className="inline-flex items-center gap-1">
                  <Bot size={14} strokeWidth={1.8} className="text-icon" />
                  Drafted by the agent
                </span>
              )
            }
          >
            <Textarea
              value={body}
              onChange={(e) => setSummary(e.target.value)}
              // Keys stay in the field: no app shortcut fires, nothing posts.
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="A comment on the whole PR (optional)"
              className="h-full resize-none"
            />
          </Field>
        </div>
        {/* A sheet inside the dialog's 20px sides, as the left column is: its
            right edge on the footer's button's, its top on the column's. */}
        <section
          aria-label="Threads that post"
          className="mt-1 mr-5 flex min-w-0 flex-1 flex-col rounded-xl bg-dialog-well"
        >
          <h3 className="type-heading shrink-0 px-5 pt-4 pb-2">
            {items.length > 0 ? plural(items.length, 'thread') : 'No threads'}
          </h3>
          <div className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto px-2.5">
            {context && items.length > 0 ? (
              <ThreadItems
                items={items}
                context={context}
                onNavigate={(scope, path, id) => {
                  onNavigate(scope, path, id);
                  close();
                }}
                onOpened={close}
              />
            ) : (
              <p className="type-caption px-2.5">Only the verdict and summary post.</p>
            )}
          </div>
        </section>
      </div>
      <DialogFooter status={error && <WriteError {...error} />}>
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button disabled={busy || !canPost(toPost)} onClick={() => void post()}>
          {busy && <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />}
          {postLabel(review.provider, toPost)}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Why the post failed, and what reached the PR before it did. */
function WriteError({
  error,
  posted,
}: {
  error: PrWriteError;
  /** Drafts that reached the PR before the error; the rest are still drafts. */
  posted: number;
}) {
  const kept =
    posted > 0
      ? `Posted ${plural(posted, 'comment')}; the rest are kept as drafts.`
      : 'Your drafts are kept.';
  // The fix is shown below, to copy.
  const why = `Could not post the review: ${writeErrorText(error, false)}. ${kept}`;
  if (error.kind !== 'scope') {
    return (
      <div className="type-caption">
        <ErrorText>{why}</ErrorText>
      </div>
    );
  }
  return (
    <div className="type-caption grid gap-1">
      <ErrorText>{why}</ErrorText>
      <div className="flex items-center gap-1 rounded-md bg-well px-2 py-1">
        <span className="flex-1 font-mono break-words text-ink-2">{error.fix}</span>
        <CopyButton text={error.fix} />
      </div>
    </div>
  );
}
