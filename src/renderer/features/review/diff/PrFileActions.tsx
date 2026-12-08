import { useMemo } from 'react';
import { ChevronDown, ChevronUp, ChevronsRight } from 'lucide-react';
import type { PrProvider } from '@shared/pr';
import { usePrReview } from '../prHooks';
import { reviewKey, useReviewSession } from '../reviewSession';
import { Checkbox, Label } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { fileRows, nextUnviewed, viewedBlob } from '../outline';
import { chordKeys } from '@renderer/lib';
import { useChord, useCommandHandlers } from '@renderer/state/keyboard';
import { REVIEW_NEXT_THREAD, REVIEW_PREV_THREAD } from '../commands';
import type { ReviewNav } from './useReviewNavigation';

const NO_MARKS: Record<string, string> = {};

/**
 * A PR view's reading controls in its file's toolbar: previous and
 * next thread or draft, which also answer their chords from any pane while
 * a file of the PR is open, and the Viewed tick for the file (a
 * file the PR doesn't change has none); once it is ticked, Next unviewed file
 * opens the first file after it still to read (the tree's ticks are the same
 * marks; `prSync` loads them as the task enters review mode).
 */
export function PrFileActions({
  pr,
  projectId,
  cwd,
  taskId,
  filePath,
  nav,
}: {
  pr: { provider: PrProvider; number: number };
  /** The PR's project and the checkout its review was fetched into. */
  projectId: string;
  cwd: string;
  taskId: string;
  filePath: string;
  /** The groups' navigation: its buttons step the focused group, this one
   *  once clicked into. */
  nav: Pick<ReviewNav, 'canStep' | 'step' | 'open'>;
}) {
  const { provider, number } = pr;
  const review = usePrReview({ projectId, cwd, number });
  const marks = useReviewSession((s) => s.viewed[reviewKey(taskId, provider, number)]);
  // Every file's marks, in the outline's order: the next unviewed one is
  // read across them.
  const rows = useMemo(
    () => (review ? fileRows(review.files, [], marks ?? NO_MARKS, []) : []),
    [review, marks],
  );
  const row = rows.find((r) => r.file.path === filePath);
  const next = row?.viewed ? nextUnviewed(rows, filePath) : null;
  const prevChord = useChord(REVIEW_PREV_THREAD);
  const nextChord = useChord(REVIEW_NEXT_THREAD);
  const threadKeys = useCommandHandlers({
    [REVIEW_PREV_THREAD]: nav.canStep ? () => nav.step(-1) : undefined,
    [REVIEW_NEXT_THREAD]: nav.canStep ? () => nav.step(1) : undefined,
  });

  return (
    <span ref={threadKeys} className="contents">
      <IconButton
        size="sm"
        title="Previous thread or draft"
        shortcut={prevChord && chordKeys(prevChord)}
        disabled={!nav.canStep}
        onClick={() => nav.step(-1)}
      >
        <ChevronUp size={14} strokeWidth={1.8} />
      </IconButton>
      <IconButton
        size="sm"
        title="Next thread or draft"
        shortcut={nextChord && chordKeys(nextChord)}
        disabled={!nav.canStep}
        onClick={() => nav.step(1)}
      >
        <ChevronDown size={14} strokeWidth={1.8} />
      </IconButton>
      {row && (
        <Label className="type-label flex cursor-pointer items-center gap-1.5 px-1.5">
          <Checkbox
            checked={row.viewed}
            aria-label={row.viewed ? 'Mark not viewed' : 'Mark viewed'}
            onCheckedChange={(viewed) =>
              useReviewSession
                .getState()
                .setViewed(
                  taskId,
                  provider,
                  number,
                  row.file.path,
                  viewed ? viewedBlob(row.file) : null,
                )
            }
          />
          Viewed
        </Label>
      )}
      {next && (
        <IconButton size="sm" title="Next unviewed file" onClick={() => nav.open(next)}>
          <ChevronsRight size={14} strokeWidth={1.8} />
        </IconButton>
      )}
    </span>
  );
}
