import * as React from 'react';
import type { MatchRange } from '@renderer/lib';

type HighlightProps = { text: string } & (
  | { /** Spans of `text` a search matched. */ ranges: readonly MatchRange[]; indices?: never }
  | { /** Single characters a fuzzy search matched. */ indices: readonly number[]; ranges?: never }
);

/** Consecutive indices as one span each, so a run reads as one mark. */
function spansOf(indices: readonly number[]): MatchRange[] {
  const spans: MatchRange[] = [];
  for (const i of [...indices].sort((a, b) => a - b)) {
    const last = spans.at(-1);
    if (last && last.end === i) last.end = i + 1;
    else if (!last || i >= last.end) spans.push({ start: i, end: i + 1 });
  }
  return spans;
}

/**
 * `text` with what a search matched in it marked: a neutral wash (`mark`),
 * the text keeping its own ink, so a match reads on a selected row too.
 */
export function Highlight({ text, ranges, indices }: HighlightProps) {
  const spans = ranges ?? spansOf(indices);
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const { start, end } of spans) {
    if (start < at || start >= text.length) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} className="rounded-sm bg-mark text-inherit">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
