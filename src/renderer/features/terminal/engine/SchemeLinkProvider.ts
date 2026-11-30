import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { MAX_URL_LENGTH, type LinkVerdict } from '@shared/links';
import { readRun } from './bufferRun';

/*
 * A `scheme://` token the terminal prints, other than http(s) (the web links
 * addon's), is a link when Dash could open it: an app link, or a file. Any
 * program writes here, so the classification decides what's underlined and
 * main's opener decides again on the click (D167).
 */

/**
 * A token starts a line or follows a space, a quote or a bracket that ends a
 * web link, so a scheme inside one (`https://x/?to=slack://y`,
 * `https://x/a[slack://y]`) isn't a token (D182); it runs to the next space,
 * quote or bracket.
 */
const TOKEN = /(?<=^|[\s({<"'`])[a-z][a-z\d+.-]*:\/\/[^\s"'`<>()[\]{}]+/gi;
/** Sentence punctuation after a link isn't part of it. */
const TRAILING = /[.,;:!?]+$/;
const LINKED: ReadonlySet<LinkVerdict['kind']> = new Set(['app', 'project-file', 'outside-file']);

export class SchemeLinkProvider implements ILinkProvider {
  constructor(
    private readonly terminal: Terminal,
    private readonly classify: (url: string) => LinkVerdict,
    private readonly open: (url: string) => void,
  ) {}

  provideLinks(row: number, callback: (links: ILink[] | undefined) => void): void {
    const buffer = this.terminal.buffer.active;
    const cols = this.terminal.cols;
    const y = row - 1;
    if (!buffer.getLine(y)) return callback(undefined);

    // Only the rows a link Dash opens could span from this one: a long wrapped
    // run (minified output) isn't joined whole on every hover.
    const reach = Math.ceil(MAX_URL_LENGTH / cols);
    let first = y;
    while (first > y - reach && buffer.getLine(first)?.isWrapped) first--;
    let last = y;
    while (last < y + reach && buffer.getLine(last + 1)?.isWrapped) last++;
    const cutBefore = buffer.getLine(first)?.isWrapped ?? false;
    const cutAfter = buffer.getLine(last + 1)?.isWrapped ?? false;
    const run = readRun(buffer, first, last);

    const links: ILink[] = [];
    for (const match of run.text.matchAll(TOKEN)) {
      const start = match.index;
      const matchEnd = start + match[0].length;
      // Part of a token the window cut: its whole may be too long, or go on past a full stop.
      if ((cutBefore && start === 0) || (cutAfter && matchEnd === run.text.length)) continue;
      const url = match[0].replace(TRAILING, '');
      const range = run.range(start, start + url.length);
      if (range.start.y > row || range.end.y < row) continue;
      if (!LINKED.has(this.classify(url).kind)) continue;
      links.push({
        range,
        text: url,
        decorations: { pointerCursor: true, underline: true },
        activate: () => this.open(url),
      });
    }
    callback(links.length > 0 ? links : undefined);
  }
}
