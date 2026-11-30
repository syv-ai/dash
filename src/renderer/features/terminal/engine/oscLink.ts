import type { IBuffer, IBufferCell, IBufferRange } from '@xterm/xterm';
import { confirm, openLink } from '@renderer/platform';
import { visibleText } from '@shared/visibleText';
import { terminalLinkVerdict } from './linkVerdict';

/*
 * A link a program prints with OSC 8 shows one text and opens another URL.
 * A web page whose text is its URL opens at once, as a plain URL the terminal
 * finds does; one whose text says something else asks first, naming the host
 * it really goes to, as xterm's own handler asks (D127): the text alone could
 * pass a phishing URL off as another. Any other link goes to the opener, whose
 * own confirm shows the real URL or path, or whose refusal says why (D167).
 */

const parse = (s: string): URL | null => {
  try {
    return new URL(s);
  } catch {
    return null;
  }
};

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

/** The link's text is its URL: the same URL once both are parsed (so case
 *  in the host, a trailing slash on a bare host and IDN against punycode
 *  don't count), or, written without a scheme, the URL with it. A text that
 *  names its scheme must name the URL's (https text on an http link asks).
 *  A URL with a user name or password always asks: `https://bank.com@evil.com`
 *  goes to evil.com. */
export function linkTextIsTarget(text: string, uri: string): boolean {
  const target = parse(uri);
  const shown = text.trim();
  if (!target || !shown || target.username || target.password) return false;
  const read = parse(HAS_SCHEME.test(shown) ? shown : `${target.protocol}//${shown}`);
  return read !== null && read.href === target.href;
}

/** How much of a link's text the confirm shows. */
const SHOWN_MAX = 200;

/** What the confirm shows: the host the URL really goes to on a line of its
 *  own (punycode for IDN, WHATWG), so its end, the registrable domain, stays
 *  in view however long it is; then the link's text, stripped of what could
 *  disguise it and cut to SHOWN_MAX, and the whole URL. */
export function linkConfirm(text: string, uri: string): { title: string; message: string } {
  const url = parse(uri);
  const shown = visibleText(text, SHOWN_MAX);
  return {
    title: `Open a page on\n${url?.hostname ?? uri}?`,
    message: `The link reads “${shown}”, but it goes to ${url?.href ?? uri}`,
  };
}

/** A cell's OSC 8 link id, 0 for none. xterm's public cell type doesn't
 *  carry it; the cell `getCell` returns does (`extended.urlId`), and a fresh
 *  cell per call has it only where the buffer set it. */
const linkId = (cell: IBufferCell | undefined): number =>
  (cell as { extended?: { urlId?: number } } | undefined)?.extended?.urlId ?? 0;

/**
 * The whole text of the link a range is on. xterm reports a link one buffer
 * line at a time (its range is 1-based, both ends in), so a link wrapped
 * onto the next lines is rebuilt: across the wrapped run of lines it is on,
 * the unbroken run of cells that carry its link id. Without an id to go on,
 * just the range's own cells.
 */
export function linkText(buffer: IBuffer, range: IBufferRange): string {
  const y = range.start.y - 1;
  const line = buffer.getLine(y);
  if (!line) return '';
  const id = linkId(line.getCell(range.start.x - 1));
  if (!id) return line.translateToString(true, range.start.x - 1, range.end.x);

  let first = y;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  let last = y;
  while (buffer.getLine(last + 1)?.isWrapped) last++;

  const cells: IBufferCell[] = [];
  let at = -1;
  for (let i = first; i <= last; i++) {
    const l = buffer.getLine(i)!;
    for (let x = 0; x < l.length; x++) {
      if (i === y && x === range.start.x - 1) at = cells.length;
      cells.push(l.getCell(x)!);
    }
  }
  // The second half of a wide character carries no text of its own.
  const inLink = (c: IBufferCell) => linkId(c) === id || c.getWidth() === 0;
  let from = at;
  while (from > 0 && inLink(cells[from - 1]!)) from--;
  let to = at;
  while (to < cells.length - 1 && inLink(cells[to + 1]!)) to++;
  return cells
    .slice(from, to + 1)
    .map((c) => c.getChars())
    .join('');
}

/** A web page a text could disguise: a mailto only drafts a mail, its recipient in view. */
const isPage = (uri: string): boolean => {
  const verdict = terminalLinkVerdict(uri);
  return verdict.kind === 'web' && verdict.scheme !== 'mailto';
};

/** Open an OSC 8 link, asking first, with Cancel focused, when it is a web
 *  page and its text isn't its URL. */
export async function openOscLink(text: string, uri: string): Promise<void> {
  const open =
    !isPage(uri) ||
    linkTextIsTarget(text, uri) ||
    (await confirm({ ...linkConfirm(text, uri), confirmLabel: 'Open link', focusCancel: true }));
  if (open) await openLink(uri);
}
