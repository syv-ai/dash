import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { MAX_URL_LENGTH, type LinkVerdict } from '@shared/links';

/*
 * A `scheme://` token the terminal prints, other than http(s) (the web links
 * addon's), is a link when Dash could open it: an app link, or a file. Any
 * program writes here, so the classification decides what's underlined and
 * main's opener decides again on the click (D167).
 */

/**
 * A token starts a line or follows a space, an opening bracket or a quote, so a
 * scheme inside another link (`https://x/?to=slack://y`) isn't one; it runs to
 * the next space, quote or bracket.
 */
const TOKEN = /(?<=^|[\s([{<"'`])[a-z][a-z\d+.-]*:\/\/[^\s"'`<>()[\]{}]+/gi;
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
    // run (minified output) isn't joined whole on every hover. A token the
    // window cuts that still reaches this row is longer than MAX_URL_LENGTH,
    // which classifyLink refuses.
    const reach = Math.ceil(MAX_URL_LENGTH / cols);
    let first = y;
    while (first > y - reach && buffer.getLine(first)?.isWrapped) first--;
    let last = y;
    while (last < y + reach && buffer.getLine(last + 1)?.isWrapped) last++;
    let text = '';
    for (let i = first; i <= last; i++) text += buffer.getLine(i)!.translateToString(i === last);

    // One string index per cell, as FilePathLinkProvider maps it: a wide
    // character before a link shifts its range.
    const at = (index: number) => ({
      x: (index % cols) + 1,
      y: first + Math.floor(index / cols) + 1,
    });
    const links: ILink[] = [];
    for (const match of text.matchAll(TOKEN)) {
      const start = match.index;
      const url = match[0].replace(TRAILING, '');
      const range = { start: at(start), end: at(start + url.length - 1) };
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
