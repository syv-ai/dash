import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { Markdown } from '../Markdown';

// Text written by anyone (an issue's comment) reaches the lexer: what it
// can't parse, or shouldn't try to, shows as written rather than failing.
const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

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
});
