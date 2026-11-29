import { describe, expect, it } from 'vitest';
import type { IBuffer } from '@xterm/xterm';
import { linkConfirm, linkText, linkTextIsTarget } from '../oscLink';

describe('linkTextIsTarget: an OSC 8 link opens without asking', () => {
  it('when its text is its URL', () => {
    expect(linkTextIsTarget('https://example.com/a?b=1', 'https://example.com/a?b=1')).toBe(true);
  });

  it('when its text is the URL without its scheme, a bare host without its slash', () => {
    expect(linkTextIsTarget('example.com/docs', 'https://example.com/docs')).toBe(true);
    expect(linkTextIsTarget(' Example.com ', 'https://example.com/')).toBe(true);
  });

  it('when its text is an IDN host and the URL its punycode', () => {
    expect(linkTextIsTarget('bücher.de', 'https://xn--bcher-kva.de/')).toBe(true);
  });

  it('not when its text names something else', () => {
    expect(linkTextIsTarget('https://bank.com', 'https://evil.example/bank.com')).toBe(false);
    expect(linkTextIsTarget('the docs', 'https://example.com/docs')).toBe(false);
    expect(linkTextIsTarget('example.com', 'https://example.com.evil.example')).toBe(false);
  });

  it('not when its text says https and the link is http', () => {
    expect(linkTextIsTarget('https://example.com', 'http://example.com')).toBe(false);
    expect(linkTextIsTarget('example.com', 'http://example.com')).toBe(true);
  });

  it('never for a URL with a user name: it goes to the host after the @', () => {
    expect(linkTextIsTarget('https://bank.com@evil.com', 'https://bank.com@evil.com')).toBe(false);
    expect(linkTextIsTarget('bank.com', 'https://bank.com@evil.com')).toBe(false);
  });

  it('not when it shows no text, or only part of the URL', () => {
    expect(linkTextIsTarget('', 'https://example.com')).toBe(false);
    expect(linkTextIsTarget('example.com/do', 'https://example.com/docs')).toBe(false);
  });
});

describe('linkConfirm: what the ask shows', () => {
  it('leads with the host the URL really goes to, past a user name', () => {
    const ask = linkConfirm('https://bank.com', 'https://bank.com@evil.com/login');
    expect(ask.title).toBe('Open a page on evil.com?');
    expect(ask.message).toContain('https://bank.com@evil.com/login');
  });

  it('names an IDN host in punycode, as the URL parser gives it', () => {
    // The target's first letter is Cyrillic а (U+0430), not Latin a.
    expect(linkConfirm('apple.com', 'https://аpple.com/').title).toBe(
      'Open a page on xn--pple-43d.com?',
    );
  });

  it('strips bidi overrides and control characters from what it shows', () => {
    // A right-to-left override and a bell, built here so no tool writes them in raw.
    const [rlo, bell] = [String.fromCharCode(0x202e), String.fromCharCode(7)];
    const ask = linkConfirm(`safe${rlo}moc.evil${bell}`, 'https://evil.com/');
    expect(ask.message).toBe(
      'The link reads \u201csafemoc.evil\u201d, but it goes to https://evil.com/',
    );
  });
});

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
