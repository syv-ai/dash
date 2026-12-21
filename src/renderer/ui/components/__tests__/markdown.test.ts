import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { tags } from '@renderer/ui/__tests__/helpers/markup';
import { Markdown } from '../Markdown';

// Text written by anyone (an issue's comment) reaches the lexer: what it
// can't parse, or shouldn't try to, shows as written rather than failing.
const element = (text: string) => createElement(Markdown, { text });
const html = (text: string) => renderToStaticMarkup(element(text));
const escaped = (text: string) => text.replace(/</g, '&lt;');

afterEach(() => vi.restoreAllMocks());

describe('Markdown', () => {
  it('renders Markdown', () => {
    expect(html('**bold**')).toContain('<strong class="font-semibold">bold</strong>');
  });

  it('shows text the lexer throws on as written', () => {
    const quotes = '>'.repeat(3000);
    expect(html(quotes)).toContain(`<p class="whitespace-pre-wrap">${'&gt;'.repeat(3000)}</p>`);
  });

  it('shows text past the cap as written, without lexing it', () => {
    const lexer = vi.spyOn(marked, 'lexer');
    const long = '[]('.repeat(10_000);
    expect(html(long)).toContain(`<p class="whitespace-pre-wrap">${long}</p>`);
    expect(lexer).not.toHaveBeenCalled();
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
});
