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

/** The rows a provider read to answer for `row`: the terminal's buffer, counting. */
async function rowsRead(text: string, row: number, cols = 80) {
  const term = new Terminal({ cols, rows: 10, scrollback: 20_000, allowProposedApi: true });
  await new Promise<void>((resolve) => term.write(text, resolve));
  const read = new Set<number>();
  const active = term.buffer.active;
  const counting = new Proxy(active, {
    get: (target, key) =>
      key === 'getLine'
        ? (y: number) => (read.add(y), target.getLine(y))
        : Reflect.get(target, key, target),
  });
  const shim = { cols, buffer: { active: counting } } as unknown as XTerm;
  let out: ILink[] | undefined;
  new FilePathLinkProvider(shim, () => {}).provideLinks(row, (l) => (out = l));
  return { read: read.size, links: out ?? [] };
}

describe('FilePathLinkProvider', () => {
  it('reads only the rows a path could span from the row asked, over minified output', async () => {
    // One line over 15,000 rows; a path is at most 4096 characters, 52 rows of 80 either side.
    const { read } = await rowsRead('x'.repeat(80 * 15_000), 7_500);
    expect(read).toBeLessThanOrEqual(2 * 52 + 3);
  });

  it('drops a path the window cut, which goes on past where it was read', async () => {
    const { links } = await rowsRead(`src/${'a.ts/'.repeat(1000)}b.ts`, 1);
    expect(links).toEqual([]);
  });

  it('links a path with its line and column, and opens it there', async () => {
    const { links, found, open } = await linksOn('at src/a.ts:3:4 now');
    expect(links).toEqual([['src/a.ts:3:4', cells(1, 4, 15)]]);
    found[0]!.activate({} as MouseEvent, found[0]!.text);
    expect(open).toHaveBeenCalledWith('src/a.ts', 3, 4);
  });

  it('links a path from the home folder whole', async () => {
    expect((await linksOn('see ~/notes/a.md')).links).toEqual([['~/notes/a.md', cells(1, 5, 16)]]);
  });

  it.each([
    ['docs/møde/notes/a.md', 'docs/møde/notes/a.md'],
    ['docs/文档/notes/a.md', 'docs/文档/notes/a.md'],
    ['(app/[id]/edit/page.tsx)', 'app/[id]/edit/page.tsx'],
    ['app/(shop)/[[...slug]]/page.tsx:3', 'app/(shop)/[[...slug]]/page.tsx:3'],
    ['[id]/page.tsx', '[id]/page.tsx'],
    ['src/a+b/c/d.ts', 'src/a+b/c/d.ts'],
  ])('links %s whole', async (text, link) => {
    expect((await linksOn(text)).links.map(([shown]) => shown)).toEqual([link]);
  });

  it.each([
    'src/$id/edit/page.tsx',
    'src/{slug}/edit/page.tsx',
    'src/a&b/c/d.ts',
    "src/a'b/c/d.ts",
    'src/a.ts.map',
    '文档/notes/a.md',
    'https://x.dev/?f=src/a.ts',
  ])('links no part of %s, a path it cannot read whole', async (text) => {
    expect((await linksOn(text)).links).toEqual([]);
  });

  it.each([
    ['Update(src/a.ts)', ['src/a.ts']],
    ['[docs/a.md](docs/a.md)', ['docs/a.md', 'docs/a.md']],
    ['[vite]src/a.ts', ['src/a.ts']],
    ['+src/a.ts', ['src/a.ts']],
    ['--out=src/a.ts,src/b.ts', ['src/a.ts', 'src/b.ts']],
    ['│src/a.ts│', ['src/a.ts']],
    ['"docs/"/etc/a.conf', ['/etc/a.conf']],
    ['[src/foo](src/foo.ts)', ['src/foo.ts']],
    ['[docs/](docs/a.md)', ['docs/a.md']],
    ['src/foo→src/bar.ts', ['src/bar.ts']],
    ["['src/a','src/b.py']", ['src/b.py']],
    ['See src/a.ts. Then src/b.ts:3.', ['src/a.ts', 'src/b.ts:3']],
    ['查看src/a.ts文件', ['src/a.ts']],
  ])('links the paths in %s', async (text, links) => {
    expect((await linksOn(text)).links.map(([shown]) => shown)).toEqual(links);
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
