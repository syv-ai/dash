import type { IBuffer, IBufferCell, IBufferRange } from '@xterm/xterm';
import { confirm, openLink } from '@renderer/platform';
import type { LinkVerdict } from '@shared/links';
import { visibleText } from '@shared/visibleText';
import { terminalLinkVerdict } from './linkVerdict';

/*
 * A link a program prints with OSC 8 shows one text and opens another target.
 * One whose text is its target opens at once, as a plain URL the terminal finds
 * does. One whose text says something else asks first, naming where it really
 * goes, wherever main won't ask itself (D182, amending D167): a web page or a
 * mail, an app link whose scheme opens without asking, a file whose type does.
 * The text alone could pass one target off as another. A link main asks about
 * shows its real URL or path in that ask; a file in the task only opens a view
 * in Dash; a refused one gets the opener's reason.
 */

const parse = (s: string): URL | null => {
  try {
    return new URL(s);
  } catch {
    return null;
  }
};

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

/** The link's text is its target: the same URL once both are parsed (so case
 *  in the host, a trailing slash on a bare host and IDN against punycode
 *  don't count), or, written without its scheme (`example.com`, `a@b.dk`,
 *  `/tmp/a.pdf`), the target with it. A text that names its scheme must name
 *  the target's (https text on an http link asks). A URL with a user name or
 *  password always asks: `https://bank.com@evil.com` goes to evil.com. */
export function linkTextIsTarget(text: string, uri: string): boolean {
  const target = parse(uri);
  const shown = text.trim();
  if (!target || !shown || target.username || target.password) return false;
  const readings = HAS_SCHEME.test(shown)
    ? [shown]
    : [shown, `${target.protocol}//${shown}`, `${target.protocol}${shown}`];
  return readings.some((r) => parse(r)?.href === target.href);
}

/** How much of a link's text, or a mail's recipient, the confirm shows. */
const SHOWN_MAX = 200;

/** A mail link's recipient as the person reads it, decoded and cleaned. */
function recipient(url: URL): string {
  let to = url.pathname || (url.searchParams.get('to') ?? '');
  try {
    to = decodeURIComponent(to);
  } catch {
    // classifyLink refuses an undecodable address; shown as it is otherwise.
  }
  return visibleText(to, SHOWN_MAX);
}

/** What the terminal asks before a link whose text isn't its target, or null
 *  where it needn't (D182). The title names where it goes: the host a page is
 *  on (punycode for IDN, on a line of its own so the registrable domain stays
 *  in view), a mail's recipient, the link's scheme (the renderer doesn't know
 *  the app's name), a file's path. The message gives the text, stripped of what
 *  could disguise it and cut to SHOWN_MAX, and the whole target. */
export function linkConfirm(
  text: string,
  verdict: LinkVerdict,
): { title: string; message: string } | null {
  const reads = `The link reads “${visibleText(text, SHOWN_MAX)}”, but it`;
  switch (verdict.kind) {
    case 'web': {
      const url = new URL(verdict.url);
      return verdict.scheme === 'mailto'
        ? { title: `Write to\n${recipient(url)}?`, message: `${reads} writes to ${url.href}` }
        : { title: `Open a page on\n${url.hostname}?`, message: `${reads} goes to ${url.href}` };
    }
    case 'app':
      return verdict.ask
        ? null
        : {
            title: `Open a ${verdict.scheme}: link?`,
            message: `${reads} opens ${visibleText(verdict.url)}`,
          };
    case 'outside-file': {
      if (verdict.open !== 'direct') return null;
      const path = visibleText(verdict.path);
      return { title: `Open the file\n${path}?`, message: `${reads} opens ${path}` };
    }
    case 'project-file':
    case 'refused':
      return null;
  }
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

/** Open an OSC 8 link, asking first, with Cancel focused, when its text
 *  isn't its target and main won't ask. */
export async function openOscLink(text: string, uri: string): Promise<void> {
  const ask = linkTextIsTarget(text, uri) ? null : linkConfirm(text, terminalLinkVerdict(uri));
  if (ask && !(await confirm({ ...ask, confirmLabel: 'Open link', focusCancel: true }))) return;
  await openLink(uri);
}
