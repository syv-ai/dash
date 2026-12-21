import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from '../htmlToMarkdown';

describe('htmlToMarkdown', () => {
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

  it('reads text nested deeper than it can afford to walk as plain text, its blocks as lines', () => {
    const deep = `${'<div>'.repeat(60)}<p>Tom &amp; *Jerry*&#27;</p><p>2. &lt;b&gt;</p>${'</div>'.repeat(60)}`;
    expect(htmlToMarkdown(deep)).toBe('Tom & \\*Jerry\\*\n\n2\\. \\<b>');
  });

  it('stays fast on deep nesting, growing near linearly with it', () => {
    // 5 KB and 50 KB of opening tags, holding nothing: turndown's blank check walks each one's descendants.
    const nested = (chars: number) => {
      const depth = chars / '<div>'.length;
      return `${'<div>'.repeat(depth)}${'</div>'.repeat(depth)}`;
    };
    // The fastest of a few runs, so a pause elsewhere doesn't count.
    const time = (html: string) =>
      Math.min(
        ...Array.from({ length: 3 }, () => {
          const start = performance.now();
          htmlToMarkdown(html);
          return performance.now() - start;
        }),
      );
    const small = Math.max(time(nested(5_000)), 1);
    const large = time(nested(50_000));
    expect(large).toBeLessThan(small * 10 * 3);
    expect(large).toBeLessThan(500);
  });
});
