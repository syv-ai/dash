/** A fenced code block's opening or closing fence (CommonMark: up to three spaces in). */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The fence `line` starts with (its run of backticks or tildes), if any. */
function fenceMarker(line: string): string | undefined {
  return FENCE.exec(line)?.[1];
}

/** The fence a code block opens with on `line`, if one opens there. */
export function openingFence(line: string): string | undefined {
  const open = fenceMarker(line);
  // A backtick in a backtick fence's info string makes the line a code span instead.
  if (!open || (open[0] === '`' && line.slice(line.indexOf(open) + open.length).includes('`')))
    return undefined;
  return open;
}

/** Whether `line` closes the code block that `open` opened. */
export function closesFence(line: string, open: string): boolean {
  const close = fenceMarker(line);
  return (
    !!close && close.startsWith(open[0]!) && close.length >= open.length && line.trim() === close
  );
}

/** The code block still open at `text`'s end, if one is: its fence and where its line starts. */
function openFence(text: string): { marker: string; start: number } | undefined {
  let open: { marker: string; start: number } | undefined;
  let start = 0;
  for (const line of text.split('\n')) {
    if (!open) {
      const marker = openingFence(line);
      if (marker) open = { marker, start };
    } else if (closesFence(line, open.marker)) open = undefined;
    start += line.length + 1;
  }
  return open;
}

/** Markdown `text` with a code block left open at its end closed, so what follows it isn't read as code. */
export function closedMarkdown(text: string): string {
  const open = openFence(text);
  return open ? `${text}\n${open.marker}` : text;
}

/**
 * Markdown `text` in at most `length` characters, closed (`closedMarkdown`),
 * ending in `…` when cut; '' when no room is left for any. A cut inside a
 * code block closes it, or, when its fence is too long to repeat in the
 * room, falls before the line that opened it.
 */
export function clipMarkdown(text: string, length: number): string {
  const whole = closedMarkdown(text);
  if (whole.length <= length) return whole;
  if (length < 2) return '';
  for (let room = length - 1; ; ) {
    const cut = `${cutText(text, room).trimEnd()}…`;
    const open = openFence(cut);
    if (!open) return cut;
    const closed = `${cut}\n${open.marker}`;
    if (closed.length <= length) return closed;
    // Shorter, still inside the block, until that would cut into its fence's line.
    const shorter = room - (closed.length - length);
    room = shorter > open.start + open.marker.length ? shorter : open.start;
  }
}

/** `text`'s first `length` code units, one fewer when that would split a surrogate pair. */
function cutText(text: string, length: number): string {
  if (text.length <= length) return text;
  const last = text.charCodeAt(length - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}
