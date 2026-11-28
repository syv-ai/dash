import type { PrReviewThread } from '@shared/types';
import type { RailMarkSource } from '@renderer/features/editor';
import { threadHeadline } from '../outline';

/** The review rail's marks for a file's threads: one per thread on a line
 *  (from its `startLine`, when multi-line, to `line`), resolved or open; a
 *  thread off the code has none. */
export function threadMarks(threads: readonly PrReviewThread[]): RailMarkSource[] {
  return threads.flatMap((t) =>
    t.line === null
      ? []
      : [
          {
            id: t.id,
            kind: t.resolved ? ('resolved' as const) : ('thread' as const),
            line: t.line,
            startLine: t.startLine ?? t.line,
            endLine: t.line,
            who: `@${t.comments[0]?.author ?? 'ghost'}`,
            text: threadHeadline(t),
          },
        ],
  );
}
