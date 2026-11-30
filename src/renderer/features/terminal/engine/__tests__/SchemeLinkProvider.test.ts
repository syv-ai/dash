import { describe, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/headless';
import type { ILink, Terminal as XTerm } from '@xterm/xterm';
import { classifyLink, NO_LINK_SETTINGS, type LinkSettings } from '@shared/links';
import { SchemeLinkProvider } from '../SchemeLinkProvider';

const COLS = 40;

/** A headless terminal showing `text`, and the provider over it with `settings`. */
async function shown(text: string, settings: LinkSettings = NO_LINK_SETTINGS) {
  const term = new Terminal({ cols: COLS, rows: 10, allowProposedApi: true });
  await new Promise<void>((resolve) => term.write(text, resolve));
  const open = vi.fn();
  const provider = new SchemeLinkProvider(
    term as unknown as XTerm,
    (url) => classifyLink(url, { platform: 'darwin', settings, roots: [] }),
    open,
  );
  const links = (row: number) => {
    let out: ILink[] | undefined;
    provider.provideLinks(row, (l) => (out = l));
    return out ?? [];
  };
  return { links, open };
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
    const { links } = await shown('(slack://a). slack://b, [slack://c]');
    expect(texts(links(1))).toEqual(['slack://a', 'slack://b', 'slack://c']);
  });

  it('only where a token starts, not a scheme inside another link', async () => {
    const { links } = await shown('https://e.com/?to=slack://x x/slack://y');
    expect(links(1)).toEqual([]);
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
});
