/** A fenced code block's opening or closing fence (CommonMark: up to three spaces in). */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The fence `line` starts with (its run of backticks or tildes), if any. */
export function fenceMarker(line: string): string | undefined {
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

/** The fence of a code block still open at `text`'s end, if one is. */
function unclosedFence(text: string): string | undefined {
  let open: string | undefined;
  for (const line of text.split('\n')) {
    if (!open) open = openingFence(line);
    else if (closesFence(line, open)) open = undefined;
  }
  return open;
}

/**
 * Markdown `text` in at most `length` characters, ending in `…` when cut,
 * with a code block the cut lands in closed, so what follows it isn't read
 * as code; '' when no room is left for any.
 */
export function clipMarkdown(text: string, length: number): string {
  if (text.length <= length) return text;
  for (let room = length - 1; room > 0; ) {
    const cut = `${cutText(text, room).trimEnd()}…`;
    const fence = unclosedFence(cut);
    const clipped = fence ? `${cut}\n${fence}` : cut;
    if (clipped.length <= length) return clipped;
    room -= clipped.length - length;
  }
  return '';
}

/** `text`'s first `length` code units, one fewer when that would split a surrogate pair. */
function cutText(text: string, length: number): string {
  if (text.length <= length) return text;
  const last = text.charCodeAt(length - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}
