import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/headless';
import type { IBuffer } from '@xterm/xterm';
import { classifyLink, NO_LINK_SETTINGS, type LinkSettings } from '@shared/links';
import { linkConfirm, linkText, linkTextIsTarget } from '../oscLink';

/** What the renderer makes of `uri` (no roots, as the terminal asks: D182). */
const verdict = (uri: string, settings: Partial<LinkSettings> = {}) =>
  classifyLink(uri, {
    platform: 'darwin',
    settings: { ...NO_LINK_SETTINGS, ...settings },
    roots: [],
  });
/** The confirm for a link to `uri` reading `text`; it asks for these. */
const ask = (text: string, uri: string, settings: Partial<LinkSettings> = {}) =>
  linkConfirm(text, verdict(uri, settings))!;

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

  it('when its text is a mail address, a path or an app link without its scheme', () => {
    expect(linkTextIsTarget('a@b.dk', 'mailto:a@b.dk')).toBe(true);
    expect(linkTextIsTarget('mailto:a@b.dk', 'mailto:a@b.dk')).toBe(true);
    expect(linkTextIsTarget('/tmp/a.pdf', 'file:///tmp/a.pdf')).toBe(true);
    expect(linkTextIsTarget('channel?id=1', 'slack://channel?id=1')).toBe(true);
    expect(linkTextIsTarget('boss@bank.dk', 'mailto:evil@x.dk')).toBe(false);
  });

  it('not when it shows no text, or only part of the URL', () => {
    expect(linkTextIsTarget('', 'https://example.com')).toBe(false);
    expect(linkTextIsTarget('example.com/do', 'https://example.com/docs')).toBe(false);
  });
});

describe('linkConfirm: what the ask shows', () => {
  it('leads with the host the URL really goes to, past a user name', () => {
    const confirm = ask('https://bank.com', 'https://bank.com@evil.com/login');
    expect(confirm.title).toBe('Open a page on\nevil.com?');
    expect(confirm.message).toContain('https://bank.com@evil.com/login');
  });

  it("names a mail's recipient", () => {
    expect(ask('support', 'mailto:evil@x.dk?subject=hi')).toEqual({
      title: 'Write to\nevil@x.dk?',
      message: 'The link reads “support”, but it writes to mailto:evil@x.dk?subject=hi',
    });
  });

  it('names the scheme of an app link that opens without asking, and leaves the rest to main', () => {
    expect(ask('docs', 'slack://channel?id=1', { alwaysOpenSchemes: ['slack'] })).toEqual({
      title: 'Open a slack: link?',
      message: 'The link reads “docs”, but it opens slack://channel?id=1',
    });
    expect(linkConfirm('docs', verdict('slack://channel?id=1'))).toBeNull();
  });

  it('names the path of a file whose type opens without asking, and leaves the rest to main', () => {
    expect(ask('notes', 'file:///tmp/r.pdf', { alwaysOpenFileTypes: ['pdf'] })).toEqual({
      title: 'Open the file\n/tmp/r.pdf?',
      message: 'The link reads “notes”, but it opens /tmp/r.pdf',
    });
    expect(linkConfirm('notes', verdict('file:///tmp/r.pdf'))).toBeNull();
    expect(linkConfirm('notes', verdict('file:///tmp/run.command'))).toBeNull();
  });

  it('asks nothing of a file in the task, which only opens a view in Dash, nor of a refused link', () => {
    const inTask = classifyLink('file:///p/a.ts', {
      platform: 'darwin',
      settings: NO_LINK_SETTINGS,
      roots: ['/p'],
    });
    expect(inTask.kind).toBe('project-file');
    expect(linkConfirm('README', inTask)).toBeNull();
    expect(linkConfirm('docs', verdict('javascript:alert(1)'))).toBeNull();
  });

  it('names an IDN host in punycode, as the URL parser gives it', () => {
    // The target's first letter is Cyrillic а (U+0430), not Latin a.
    expect(ask('apple.com', 'https://аpple.com/').title).toBe('Open a page on\nxn--pple-43d.com?');
  });

  it('strips bidi overrides and control characters from what it shows', () => {
    // A right-to-left override and a bell, built here so no tool writes them in raw.
    const [rlo, bell] = [String.fromCharCode(0x202e), String.fromCharCode(7)];
    expect(ask(`safe${rlo}moc.evil${bell}`, 'https://evil.com/').message).toBe(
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

describe('linkConfirm: hostile sizes', () => {
  it('puts a 253-character host on a line of its own, whole, with its registrable domain', () => {
    // Labels of 63, 63, 63 and 61 characters and three dots: DNS's longest name.
    const host = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), `${'d'.repeat(53)}.evil.co`].join(
      '.',
    );
    expect(host).toHaveLength(253);
    const confirm = ask('docs', `https://${host}/`);
    expect(confirm.title).toBe(`Open a page on\n${host}?`);
    expect(confirm.title.split('\n')[1]).toMatch(/\.evil\.co\?$/);
  });

  it('cuts a long text to 200 characters and an ellipsis', () => {
    const confirm = ask('x'.repeat(5000), 'https://example.com/');
    expect(confirm.message).toContain(`“${'x'.repeat(200)}…”`);
    expect(confirm.message).not.toContain('x'.repeat(201));
  });

  it('strips line and paragraph separators and format characters from the text', () => {
    const [lsep, zwsp] = [String.fromCharCode(0x2028), String.fromCharCode(0x200b)];
    expect(ask(`a${lsep}b${zwsp}c`, 'https://e.com/').message).toContain('“abc”');
  });
});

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
