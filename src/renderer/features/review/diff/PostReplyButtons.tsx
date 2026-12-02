import { CheckCheck, Loader2, Send } from 'lucide-react';
import type { DiffComment } from '@shared/diffComments';
import { useReviewSession } from '../reviewSession';
import { Button } from '@renderer/ui/primitives';
import type { PrThreadContext } from './usePrThreadContext';

/** Post reply / Post & resolve on the own PR: the person's gate for a reply (theirs or the
 *  agent's). */
export function PostReplyButtons({
  draft,
  postReply,
}: {
  draft: DiffComment;
  postReply: NonNullable<PrThreadContext['postReply']>;
}) {
  const posting = useReviewSession((s) => !!s.posting[draft.id]);
  const post = (resolve: boolean) => postReply(draft, resolve);
  return (
    <>
      <Button size="sm" variant="secondary" disabled={posting} onClick={() => post(false)}>
        {posting ? (
          <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />
        ) : (
          <Send size={14} strokeWidth={1.8} />
        )}
        Post reply
      </Button>
      <Button size="sm" variant="secondary" disabled={posting} onClick={() => post(true)}>
        <CheckCheck size={14} strokeWidth={1.8} />
        Post &amp; resolve
      </Button>
    </>
  );
}
