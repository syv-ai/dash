import { describe, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/headless';
import { WebLinksAddon } from '@xterm/addon-web-links';
import type { ILink, ILinkProvider, Terminal as XTerm } from '@xterm/xterm';
import { classifyLink, NO_LINK_SETTINGS, type LinkSettings } from '@shared/links';
import { SchemeLinkProvider } from '../SchemeLinkProvider';

const COLS = 40;

const linksOf = (provider: ILinkProvider, row: number) => {
  let out: ILink[] | undefined;
  provider.provideLinks(row, (l) => (out = l));
  return out ?? [];
};

/** A headless terminal showing `text`, and the provider over it with `settings`. */
async function shown(text: string, settings: LinkSettings = NO_LINK_SETTINGS, cols = COLS) {
  const term = new Terminal({ cols, rows: 10, allowProposedApi: true });
  await new Promise<void>((resolve) => term.write(text, resolve));
  const open = vi.fn();
  const provider = new SchemeLinkProvider(
    term as unknown as XTerm,
    (url) => classifyLink(url, { platform: 'darwin', settings, roots: [] }),
    open,
  );
  return { links: (row: number) => linksOf(provider, row), open, term, provider };
}

const texts = (links: ILink[]) => links.map((l) => l.text);

describe('SchemeLinkProvider: links a scheme:// token Dash can open', () => {
  it('an app link and a file link, each with its range, opening its own text', async () => {
    const { links, open } = await shown('go slack://x or file:///p/a.ts now');
    const found = links(1);
    expect(texts(found)).toEqual(['slack://x', 'file:///p/a.ts']);
    expect(found[0]!.range).toEqual({ start: { x: 4, y: 1 }, end: { x: 12, y: 1 } });
    found[1]!.activate({} as MouseEvent, found[1]!.text);
    expect(open).toHaveBeenCalledWith('file:///p/a.ts');
  });

  it('a scheme the person added', async () => {
    const settings = { ...NO_LINK_SETTINGS, schemes: ['foo'] };
    expect(texts((await shown('foo://x', settings)).links(1))).toEqual(['foo://x']);
  });

  it('not an unknown, denied or script scheme, nor a remote file', async () => {
    const { links } = await shown('foo://x javascript://x ms-msdt://x smb://h/s file://h/a');
    expect(links(1)).toEqual([]);
  });

  it('not a web link: the web links addon has those', async () => {
    expect((await shown('https://example.com/a')).links(1)).toEqual([]);
  });

  it('without a trailing full stop, comma or closing bracket', async () => {
    const { links } = await shown('(slack://a). slack://b, {slack://c} slack://d]');
    expect(texts(links(1))).toEqual(['slack://a', 'slack://b', 'slack://c', 'slack://d']);
  });

  it('only where a token starts, not a scheme inside a web link', async () => {
    const { links } = await shown(
      'https://e.com/?to=slack://x x/slack://y https://e.com/a[slack://z]b',
      NO_LINK_SETTINGS,
      120,
    );
    expect(links(1)).toEqual([]);
  });

  it('as one link over an https URL it carries, which the web links addon would link alone', async () => {
    const { term, provider } = await shown('vscode://x?url=https://e.com/a', NO_LINK_SETTINGS, 80);
    // As TerminalSessionManager registers them: the scheme links first.
    const providers: ILinkProvider[] = [provider];
    new WebLinksAddon().activate({
      buffer: term.buffer,
      cols: term.cols,
      registerLinkProvider: (p: ILinkProvider) => (providers.push(p), { dispose() {} }),
    } as unknown as XTerm);
    // xterm's rule: the first provider with a link at the cell has it.
    const at = (x: number) =>
      providers
        .map((p) => linksOf(p, 1).find((l) => l.range.start.x <= x && x <= l.range.end.x))
        .find(Boolean)?.text;
    expect(linksOf(providers[1]!, 1).map((l) => l.text)).toEqual(['https://e.com/a']);
    expect(at(20)).toBe('vscode://x?url=https://e.com/a');
  });

  it('wrapped onto the next row, from either row', async () => {
    const url = `slack://${'a'.repeat(COLS)}`;
    const { links } = await shown(`go ${url} ok`);
    const range = { start: { x: 4, y: 1 }, end: { x: 11, y: 2 } };
    expect(links(1).map((l) => [l.text, l.range])).toEqual([[url, range]]);
    expect(links(2).map((l) => [l.text, l.range])).toEqual([[url, range]]);
  });

  it('not a token longer than a link Dash opens, nor its tail on a later row', async () => {
    const { links } = await shown(`slack://${'a'.repeat(9000)}`);
    expect(links(1)).toEqual([]);
    expect(links(200)).toEqual([]);
  });

  it('not a long token whose cut part, without its full stops, would be short enough', async () => {
    // At 128 columns the rows read reach exactly MAX_URL_LENGTH past the row.
    const { links } = await shown(
      `slack://${'a'.repeat(8092)}${'.'.repeat(1000)}b`,
      NO_LINK_SETTINGS,
      128,
    );
    expect(links(1)).toEqual([]);
  });
});

describe('SchemeLinkProvider: the scrollback', () => {
  it('links nothing from a token whose start scrolled out of it', async () => {
    const term = new Terminal({ cols: 20, rows: 3, scrollback: 0, allowProposedApi: true });
    await new Promise<void>((resolve) =>
      term.write(`${'a'.repeat(20)}slack://y\r\n\r\nb`, resolve),
    );
    expect([
      term.buffer.active.getLine(0)?.isWrapped,
      term.buffer.active.getLine(0)?.translateToString(true),
    ]).toEqual([true, 'slack://y']);
    const provider = new SchemeLinkProvider(
      term as unknown as XTerm,
      (url) => classifyLink(url, { platform: 'darwin', settings: NO_LINK_SETTINGS, roots: [] }),
      () => {},
    );
    expect(linksOf(provider, 1)).toEqual([]);
  });
});

describe('SchemeLinkProvider: a range covers the cells its text is in', () => {
  const rangeOf = async (text: string, cols = 120, row = 1) =>
    (await shown(text, NO_LINK_SETTINGS, cols)).links(row).map((l) => [l.text, l.range]);
  const cells = (y: number, from: number, to: number) => ({
    start: { x: from, y },
    end: { x: to, y },
  });

  it('after wide characters', async () => {
    expect(await rangeOf(`${'中'.repeat(22)} https://docs.example.com/guide slack://x`)).toEqual([
      ['slack://x', cells(1, 77, 85)],
    ]);
  });

  it('after astral characters, narrow and wide', async () => {
    expect(await rangeOf('𝐀𝐀 slack://x')).toEqual([['slack://x', cells(1, 4, 12)]]);
    expect(await rangeOf('𠀀 slack://x')).toEqual([['slack://x', cells(1, 4, 12)]]);
  });

  it('after a zero-width character', async () => {
    expect(await rangeOf('a\u200bb slack://x')).toEqual([['slack://x', cells(1, 4, 12)]]);
  });

  it('across the row end a wide character wrapped at early', async () => {
    // 中 doesn't fit in the 40th cell, so it starts the next row and leaves that cell blank.
    expect(await rangeOf(`${'a'.repeat(30)} slack://中x`, 40, 2)).toEqual([
      ['slack://中x', { start: { x: 32, y: 1 }, end: { x: 3, y: 2 } }],
    ]);
  });
});
