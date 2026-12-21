import { describe, expect, it } from 'vitest';
import { adoTextAsMarkdown } from '../htmlToMarkdown';

const htmlToMarkdown = (html: string) => adoTextAsMarkdown(html, false);

describe('adoTextAsMarkdown on HTML', () => {
  it("makes Azure DevOps' div and br lines into paragraphs and line breaks", () => {
    expect(
      htmlToMarkdown('<div>First line</div><div><br></div><div><br></div><div>a<br>b</div>'),
    ).toBe('First line\n\na  \nb');
  });

  it('keeps lists, links and code', () => {
    expect(htmlToMarkdown('<ul><li>one</li><li>two</li></ul><ol><li>first</li></ol>')).toBe(
      '-   one\n-   two\n\n1.  first',
    );
    expect(
      htmlToMarkdown('See <a href="https://x.example/doc">the doc</a>, <code>npm i</code>'),
    ).toBe('See [the doc](https://x.example/doc), `npm i`');
    expect(htmlToMarkdown('<pre><code>line1\nline2</code></pre>')).toBe('```\nline1\nline2\n```');
  });

  it('makes an image a link, as its attachment needs a credential to load', () => {
    expect(
      htmlToMarkdown('<img src="https://dev.azure.com/o/_apis/wit/attachments/1" alt="shot"><img>'),
    ).toBe('[shot](https://dev.azure.com/o/_apis/wit/attachments/1)');
    expect(htmlToMarkdown('<img src="https://x.example/a.png">')).toBe(
      '[image](https://x.example/a.png)',
    );
  });

  it('escapes a `<` so Markdown that drops inline HTML keeps it, but not in code', () => {
    expect(htmlToMarkdown('<div>Return List&lt;string&gt; here</div>')).toBe(
      'Return List\\<string> here',
    );
    expect(htmlToMarkdown('<code>List&lt;string&gt;</code>')).toBe('`List<string>`');
  });

  it('leaves out style and script elements', () => {
    expect(
      htmlToMarkdown('<style>p { color: red }</style><div>Kept</div><script>alert(1)</script>'),
    ).toBe('Kept');
  });

  it("escapes an image's alt text and names one inlined as a data: URI without a link", () => {
    expect(htmlToMarkdown('<img src="https://x.example/a.png" alt="a ] b">')).toBe(
      '[a \\] b](https://x.example/a.png)',
    );
    expect(htmlToMarkdown('<img src="data:image/png;base64,AAAA" alt="shot">')).toBe('shot');
    expect(htmlToMarkdown('<img src=" DATA:image/png;base64,AAAA">')).toBe('image');
  });

  it("keeps a code block's blank lines", () => {
    expect(
      htmlToMarkdown('<pre><code>a\n\n\n\nb</code></pre><div><br></div><div><br></div><p>c</p>'),
    ).toBe('```\na\n\n\n\nb\n```\n\nc');
  });

  it('decodes entities and answers nothing for empty input', () => {
    expect(htmlToMarkdown('<p>Tom &amp; Jerry&nbsp;&lt;3</p>')).toBe('Tom & Jerry \\<3');
    expect(htmlToMarkdown('')).toBe('');
    expect(htmlToMarkdown('<div><br></div>')).toBe('');
  });

  it('drops control, bidi, zero-width and invisible characters', () => {
    expect(htmlToMarkdown('<p>a\u202eb\u200bc&#7;d\u2066e\ufeff</p>')).toBe('abcde');
    expect(htmlToMarkdown('<p>a\u061cb\u2060c\u2064de</p>')).toBe('abcde');
  });

  it('keeps the tag characters a subdivision flag is made of', () => {
    const scotland = '🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';
    expect(htmlToMarkdown(`<p>${scotland}</p>`)).toBe(scotland);
  });

  it('keeps the joiners and direction marks emoji, Persian, Indic and mixed-direction text need', () => {
    const text = '👩\u200d💻 می\u200cخواهم क्\u200dष a\u200eb\u200fc';
    expect(htmlToMarkdown(`<p>${text}</p>`)).toBe(text);
  });

  it('drops a line of only unseen characters before it counts as text', () => {
    expect(htmlToMarkdown('<div>a</div><div>\u200b</div><div><br></div><div>b</div>')).toBe(
      'a\n\nb',
    );
  });

  it('keeps a list whose items are left open as a list', () => {
    const items = htmlToMarkdown(`<ul>${'<li>step '.repeat(45)}</ul>`).split('\n');
    expect(items.filter((line) => line === '-   step')).toHaveLength(45);
  });

  it('reads text nested deeper than it can afford to convert as plain text, its blocks as lines', () => {
    const deep = `${'<div>'.repeat(1_000)}<p title="hidden">Tom &amp; *Jerry*&#27;</p><script>run()</script><!-- note --><p>2. &lt;b&gt;</p>`;
    expect(htmlToMarkdown(deep)).toBe('Tom & \\*Jerry\\*\n\n2\\. \\<b>');
  });

  it('reads only the start of text too long to parse, marking the cut', () => {
    const text = htmlToMarkdown('<p>word</p>'.repeat(20_000));
    expect(text.startsWith('word\n\nword')).toBe(true);
    expect(text.endsWith('\n\n…')).toBe(true);
    expect(text.length).toBeLessThan(60_000);
  });

  it('cuts text too long to parse between the halves of a character, never inside it', () => {
    expect(htmlToMarkdown(`${'a'.repeat(99_999)}😀 more`)).toBe(`${'a'.repeat(99_999)}\n\n…`);
  });

  it('answers nothing for markup alone too long to parse, not a lone mark of the cut', () => {
    expect(htmlToMarkdown('<br>'.repeat(30_000))).toBe('');
  });

  // 1.25 KB and 25 KB of each: a run that grows with the square of its length takes about a second on the larger.
  it.each([
    ['deep nesting', '<div>'],
    ['self-closing divs, each opening one', '<div/>'],
    ['divs whose closers name another element', '<div></x>'],
  ])('stays fast on %s, growing near linearly with it', (_shape, unit) => {
    const html = (chars: number) => unit.repeat(chars / unit.length);
    // The fastest of a few runs, so a pause elsewhere doesn't count.
    const time = (chars: number) =>
      Math.min(
        ...Array.from({ length: 3 }, () => {
          const start = performance.now();
          htmlToMarkdown(html(chars));
          return performance.now() - start;
        }),
      );
    const small = Math.max(time(1_250), 5);
    expect(time(25_000)).toBeLessThan(small * 20 * 1.5);
  });
});
