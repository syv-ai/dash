// Finding a query in text the same way in either process: a fixed string,
// case ignored, every index an index into the text as given.

/** Lowercases `s` without ever changing its length: a character whose
 *  lowercase is longer (`İ` becomes two units) stays as it is, so indices into
 *  the result are indices into `s`. */
export function lowerKeepingLength(s: string): string {
  const fast = s.toLowerCase();
  if (fast.length === s.length) return fast;
  let out = '';
  for (const c of s) {
    const l = c.toLowerCase();
    out += l.length === c.length ? l : c;
  }
  return out;
}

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
