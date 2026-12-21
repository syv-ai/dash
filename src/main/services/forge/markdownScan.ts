/** A fenced code block's opening or closing fence (CommonMark: up to three spaces in). */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The fence `line` starts with (its run of backticks or tildes), if any. */
export function fenceMarker(line: string): string | undefined {
  return FENCE.exec(line)?.[1];
}

/** End of the line starting at `at`: its `\n`, or the text's end. */
function lineEnd(text: string, at: number): number {
  const end = text.indexOf('\n', at);
  return end === -1 ? text.length : end;
}

/**
 * Where the fenced code block opening on the line at `at` ends: past its
 * closing line, or the text's end when it is never closed (as CommonMark
 * reads it). -1 when no block opens there.
 */
function fencedBlockEnd(text: string, at: number): number {
  const end = lineEnd(text, at);
  const line = text.slice(at, end);
  const open = fenceMarker(line);
  // A backtick in a backtick fence's info string makes the line a code span instead.
  if (!open || (open[0] === '`' && line.slice(line.indexOf(open) + open.length).includes('`')))
    return -1;
  for (let from = end + 1; from < text.length; ) {
    const to = lineEnd(text, from);
    const next = text.slice(from, to);
    const close = fenceMarker(next);
    if (close?.startsWith(open[0]!) && close.length >= open.length && next.trim() === close)
      return Math.min(to + 1, text.length);
    from = to + 1;
  }
  return text.length;
}

/**
 * Where the code span a backtick run (ending at `from`, `length` long) opens
 * closes: at the next run exactly as long, before a blank line ends the
 * paragraph; -1 when none does, the run then being text. Reads the text
 * ahead once, however many runs ask, so a run of unmatched backticks stays
 * linear.
 */
function codeSpanCloser(text: string): (from: number, length: number) => number {
  const runs = new Map<number, { starts: number[]; next: number }>();
  const blank = /\n[ \t]*\n/g;
  let paragraphEnd = -1;
  let frontier = 0;
  return (from, length) => {
    if (paragraphEnd < from) {
      blank.lastIndex = from;
      paragraphEnd = blank.exec(text)?.index ?? text.length;
    }
    const seen = runs.get(length);
    if (seen) {
      while (seen.next < seen.starts.length && seen.starts[seen.next]! < from) seen.next++;
      const at = seen.starts[seen.next];
      if (at !== undefined) return at < paragraphEnd ? at : -1;
    }
    for (;;) {
      const at = text.indexOf('`', frontier);
      if (at === -1 || at >= paragraphEnd) {
        frontier = at === -1 ? text.length : at;
        return -1;
      }
      let end = at;
      while (text[end] === '`') end++;
      frontier = end;
      const same = runs.get(end - at) ?? { starts: [], next: 0 };
      same.starts.push(at);
      runs.set(end - at, same);
      if (end - at === length && at >= from) {
        same.next = same.starts.length - 1;
        return at;
      }
    }
  };
}

/**
 * `text` without its HTML comments, which GitHub shows as nothing (an issue
 * template's guidance, a hidden note), so a prompt never carries text the
 * person couldn't see. What GitHub shows as written stays: a comment in a
 * fenced code block or a code span, and a `<!--` never closed. One forward
 * pass.
 */
export function withoutHtmlComments(text: string): string {
  const closer = codeSpanCloser(text);
  let kept = '';
  let from = 0;
  // Past the first `<!--` with no `-->` after it, no later one has one either.
  let unclosed = false;
  for (let i = 0; i < text.length; ) {
    if (i === 0 || text[i - 1] === '\n') {
      const end = fencedBlockEnd(text, i);
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    if (text[i] === '`') {
      let run = i;
      while (text[run] === '`') run++;
      const close = closer(run, run - i);
      i = close === -1 ? run : close + (run - i);
      continue;
    }
    if (!unclosed && text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      if (close === -1) unclosed = true;
      else {
        kept += text.slice(from, i);
        i = from = close + 3;
        continue;
      }
    }
    i++;
  }
  return kept + text.slice(from);
}
