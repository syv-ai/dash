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

/** A line cut from a longer text, with where the query shows in it. */
export interface Snippet {
  text: string;
  ranges: MatchRange[];
}

/** How much of a text a snippet shows, in characters. */
const SNIPPET_CHARS = 120;
/** How far before its match a cut snippet starts, as a share of its width. */
const LEAD_SHARE = 0.3;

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

/**
 * `text` as one line, cut to about `width` characters round the first match
 * of `query`, an ellipsis where it was cut; from its start when nothing
 * matches. For a row that says where a match sits in a longer text (a
 * memory's body, a PR's comment).
 */
export function snippetAround(text: string, query: string, width = SNIPPET_CHARS): Snippet {
  const line = text.replace(/\s+/g, ' ').trim();
  const first = matchRanges(line, query)[0];
  if (line.length <= width) return { text: line, ranges: matchRanges(line, query) };
  const from = first ? Math.max(0, first.start - Math.floor(width * LEAD_SHARE)) : 0;
  const to = Math.min(line.length, from + width);
  const lead = from > 0 ? '…' : '';
  const cut = `${lead}${line.slice(from, to)}${to < line.length ? '…' : ''}`;
  return { text: cut, ranges: matchRanges(cut, query) };
}
