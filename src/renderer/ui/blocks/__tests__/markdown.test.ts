import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { tags } from '@renderer/ui/__tests__/helpers/markup';
import { ClipboardWriteProvider } from '../CopyButton';
import { Markdown } from '../Markdown';

// Text written by anyone (an issue's comment) reaches the lexer: what it
// can't parse, or shouldn't try to, shows as written rather than failing.
const element = (text: string) => createElement(Markdown, { text });
const html = (text: string) => renderToStaticMarkup(element(text));
const escaped = (text: string) => text.replace(/</g, '&lt;');

/** The element names the text renders to, in document order. */
const names = (text: string) => tags(element(text)).map((t) => t.name);

describe('Markdown', () => {
  it('renders Markdown', () => {
    expect(names('**bold** and *more*')).toEqual(['div', 'p', 'strong', 'em']);
    expect(html('**bold**')).toContain('>bold</strong>');
  });

  it('draws the checkbox of a task, in a list with blank lines too', () => {
    for (const text of ['- [x] a\n- [ ] b', '- [x] a\n\n- [ ] b']) {
      expect(names(text).filter((name) => name === 'li')).toHaveLength(2);
      expect(html(text)).not.toContain('[');
    }
  });

  it('shows text the lexer throws on as written, in one paragraph', () => {
    const quotes = '>'.repeat(3000);
    expect(names(quotes)).toEqual(['div', 'p']);
    expect(html(quotes)).toContain(`>${'&gt;'.repeat(3000)}</p>`);
  });

  it('shows text past the cap as written, its Markdown unrendered', () => {
    const long = '**bold** '.repeat(2500);
    expect(names(long)).toEqual(['div', 'p']);
    expect(html(long)).toContain(`>${long}</p>`);
  });

  it('drops raw HTML, its comments and tags, and keeps its text as one paragraph', () => {
    const text = '<div>\n<!-- hidden <b> -->Shown <b>bold</b> and <!-- more\n-->kept\n</div>';
    expect(tags(element(text)).map((t) => t.name)).toEqual(['div', 'p']);
    expect(html(text)).toContain('>Shown bold and kept</p>');
  });

  it('keeps a raw HTML block of unclosed tags and comments as its text', () => {
    const open = '<a '.repeat(3000);
    const text = `<div>${open}<!--${open}`;
    expect(tags(element(text)).map((t) => t.name)).toEqual(['div', 'p']);
    expect(html(text)).toContain(`>${escaped(`${open}<!--${open}`.trim())}</p>`);
  });

  it('shows the same code while it grows as once it is whole, blank lines too', () => {
    const code = Array.from({ length: 90 }, (_, i) => (i % 40 === 39 ? '' : `line ${i}`)).join(
      '\n',
    );
    const shown = (isGrowing: boolean) =>
      renderToStaticMarkup(
        createElement(
          ClipboardWriteProvider,
          { value: () => Promise.resolve() },
          createElement(Markdown, { text: `Here:\n\n\`\`\`\n${code}`, isGrowing }),
        ),
      );
    expect(shown(true)).toContain(code);
    // Its blocks fade in, and are the same ones.
    expect(shown(true).replace(' markdown-writing', '')).toBe(shown(false));
  });
});
