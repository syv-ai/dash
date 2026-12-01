import { computeRowDecorations } from '../rowShades';
import type { Shade } from '../types';
import type { DiffComment } from '@shared/types';
import type { LineRange } from '@shared/lineRange';

/** One decoration on whole lines of the open file. */
export interface Band {
  lines: LineRange;
  options: {
    isWholeLine: true;
    className?: string;
    lineNumberClassName?: string;
    linesDecorationsClassName?: string;
  };
}

/**
 * The comments' marks on the open file's rows: each run of rows the same
 * comments claim is one shade band (lit while its comment is hovered), and
 * each comment has its kind's rule beside the line numbers: dashed for a
 * note to the agent, solid for a PR comment (PR-review log D10). Where comments sit in the
 * whole file is the review rail's (`ReviewRail`).
 */
export function bandDecorations(
  live: readonly DiffComment[],
  shades: ReadonlyMap<string, Shade>,
  hoveredId: string | null,
): Band[] {
  // A run is wholly the hovered comment's or not at all: its rows share one
  // signature, and the hovered comment is one contributor to it.
  const hovered = hoveredId ? live.find((c) => c.id === hoveredId) : undefined;
  const lit = (line: number) => !!hovered && hovered.startLine <= line && line <= hovered.endLine;
  const rows: Band[] = computeRowDecorations(live, shades).map((r) => ({
    lines: { start: r.startLine, end: r.endLine },
    options: {
      isWholeLine: true,
      className: `monaco-comment-line-shade-${r.signature}${lit(r.startLine) ? '-hi' : ''}`,
      lineNumberClassName: `monaco-comment-ln-shade-${r.signature}`,
    },
  }));
  const rules: Band[] = live.map((c) => ({
    lines: { start: c.startLine, end: c.endLine },
    options: { isWholeLine: true, linesDecorationsClassName: `monaco-comment-rule-${c.kind}` },
  }));
  return [...rows, ...rules];
}
