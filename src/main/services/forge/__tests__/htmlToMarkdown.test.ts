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

  it('decodes entities and answers nothing for empty input', () => {
    expect(htmlToMarkdown('<p>Tom &amp; Jerry&nbsp;&lt;3</p>')).toBe('Tom & Jerry <3');
    expect(htmlToMarkdown('')).toBe('');
    expect(htmlToMarkdown('<div><br></div>')).toBe('');
  });
});
