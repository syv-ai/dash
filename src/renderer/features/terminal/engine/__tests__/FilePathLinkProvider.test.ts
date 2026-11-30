import { describe, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/headless';
import type { ILink, Terminal as XTerm } from '@xterm/xterm';
import { FilePathLinkProvider } from '../FilePathLinkProvider';

/** The file links a headless terminal `cols` wide finds on `row` once it shows `text`. */
async function linksOn(text: string, { cols = 120, row = 1 } = {}) {
  const term = new Terminal({ cols, rows: 10, allowProposedApi: true });
  await new Promise<void>((resolve) => term.write(text, resolve));
  const open = vi.fn();
  let out: ILink[] | undefined;
  new FilePathLinkProvider(term as unknown as XTerm, open).provideLinks(row, (l) => (out = l));
  return { links: (out ?? []).map((l) => [l.text, l.range]), open, found: out ?? [] };
}

const cells = (y: number, from: number, to: number) => ({
  start: { x: from, y },
  end: { x: to, y },
});

describe('FilePathLinkProvider', () => {
  it('links a path with its line and column, and opens it there', async () => {
    const { links, found, open } = await linksOn('at src/a.ts:3:4 now');
    expect(links).toEqual([['src/a.ts:3:4', cells(1, 4, 15)]]);
    found[0]!.activate({} as MouseEvent, found[0]!.text);
    expect(open).toHaveBeenCalledWith('src/a.ts', 3, 4);
  });

  it('covers the cells its text is in after wide characters', async () => {
    expect((await linksOn('中中中 src/a.ts')).links).toEqual([['src/a.ts', cells(1, 8, 15)]]);
  });

  it('after astral characters, narrow and wide', async () => {
    expect((await linksOn('𝐀𝐀 src/a.ts')).links).toEqual([['src/a.ts', cells(1, 4, 11)]]);
    expect((await linksOn('𠀀 src/a.ts')).links).toEqual([['src/a.ts', cells(1, 4, 11)]]);
  });

  it('after a zero-width character', async () => {
    expect((await linksOn('a\u200bb src/a.ts')).links).toEqual([['src/a.ts', cells(1, 4, 11)]]);
  });

  it('on the row a wide character wrapped onto early, asked from that row', async () => {
    expect((await linksOn(`${'a'.repeat(38)} 中 src/a.ts`, { cols: 40, row: 2 })).links).toEqual([
      ['src/a.ts', cells(2, 4, 11)],
    ]);
  });
});
