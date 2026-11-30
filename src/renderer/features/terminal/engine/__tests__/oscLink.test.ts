import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/headless';
import type { IBuffer } from '@xterm/xterm';
import { linkText } from '../oscLink';

/** A buffer of `lines`: each cell one character, its link id from `ids`
 *  (a digit per cell, 0 for none), `wrapped` marking lines that continue
 *  the one above. */
function buffer(lines: { text: string; ids: string; wrapped?: boolean }[]): IBuffer {
  return {
    getLine: (y: number) => {
      const l = lines[y];
      if (!l) return undefined;
      return {
        isWrapped: Boolean(l.wrapped),
        length: l.text.length,
        getCell: (x: number) => ({
          getChars: () => l.text[x] ?? '',
          getWidth: () => 1,
          extended: { urlId: Number(l.ids[x] ?? 0) },
        }),
        translateToString: (_trim: boolean, a: number, b: number) => l.text.slice(a, b),
      };
    },
  } as unknown as IBuffer;
}

describe('linkText', () => {
  it("reads the cells of the link a range is on, and no other link's", () => {
    const b = buffer([{ text: 'see the docs or that', ids: '00001111111100022220' }]);
    expect(linkText(b, { start: { x: 5, y: 1 }, end: { x: 12, y: 1 } })).toBe('the docs');
  });

  it('rebuilds a link wrapped onto the next line, from either line', () => {
    const b = buffer([
      { text: 'go https://exam', ids: '000111111111111' },
      { text: 'ple.com/docs ok', ids: '111111111111000', wrapped: true },
      { text: 'next line', ids: '000000000' },
    ]);
    expect(linkText(b, { start: { x: 4, y: 1 }, end: { x: 15, y: 1 } })).toBe(
      'https://example.com/docs',
    );
    expect(linkText(b, { start: { x: 1, y: 2 }, end: { x: 12, y: 2 } })).toBe(
      'https://example.com/docs',
    );
  });

  it('is empty when the line is gone', () => {
    expect(linkText(buffer([]), { start: { x: 1, y: 1 }, end: { x: 4, y: 1 } })).toBe('');
  });
});

describe('linkText on a real xterm buffer', () => {
  // A tripwire: linkText reads xterm's internal link id off a cell
  // (`extended.urlId`), which xterm's public types don't carry. If an xterm
  // update moves it, this fails rather than every wrapped link asking.
  it('rebuilds an OSC 8 link the terminal wrapped over three lines', async () => {
    const term = new Terminal({ cols: 10, rows: 5, allowProposedApi: true });
    const uri = 'https://example.com/docs';
    await new Promise<void>((done) =>
      term.write(`\x1b]8;;${uri}\x07${uri}\x1b]8;;\x07 ok`, () => done()),
    );
    const buffer = term.buffer.active as unknown as IBuffer;
    expect(buffer.getLine(1)?.isWrapped).toBe(true);
    // The middle line's part, as xterm's link provider reports it.
    expect(linkText(buffer, { start: { x: 1, y: 2 }, end: { x: 10, y: 2 } })).toBe(uri);
    term.dispose();
  });
});
