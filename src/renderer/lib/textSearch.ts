import { lowerKeepingLength } from './fileSearch';

/** A matched span of a text: `start` inclusive, `end` exclusive. */
export interface MatchRange {
  start: number;
  end: number;
}

/** Every place `query` (trimmed, a fixed string, case ignored) is in `text`, in order, none overlapping. */
export function matchRanges(text: string, query: string): MatchRange[] {
  const q = lowerKeepingLength(query.trim());
  if (!q) return [];
  const lower = lowerKeepingLength(text);
  const ranges: MatchRange[] = [];
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, at + q.length)) {
    ranges.push({ start: at, end: at + q.length });
  }
  return ranges;
}
