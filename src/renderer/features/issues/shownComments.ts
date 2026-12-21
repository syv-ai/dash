import type { IssueComment, IssueDetail } from '@shared/issues';

/** How much of an opened item's text its card renders, in characters: each
 *  Markdown parse costs time in the one commit that opens it, and fifty long
 *  comments would hold the window for seconds. */
export const SHOWN_TEXT_CHARS = 60_000;

/**
 * The comments an opened item shows: the newest that fit in what its body and
 * sections leave of `budget`, oldest first, and how many earlier ones the
 * card points to on the forge instead (those the forge left out too).
 */
export function shownComments(
  detail: Pick<IssueDetail, 'body' | 'sections' | 'comments' | 'earlierComments'>,
  budget = SHOWN_TEXT_CHARS,
): { comments: IssueComment[]; earlier: number } {
  let left = detail.sections.reduce((n, s) => n - s.body.length, budget - detail.body.length);
  let first = detail.comments.length;
  while (first > 0 && detail.comments[first - 1]!.body.length <= left) {
    first--;
    left -= detail.comments[first]!.body.length;
  }
  return { comments: detail.comments.slice(first), earlier: detail.earlierComments + first };
}
