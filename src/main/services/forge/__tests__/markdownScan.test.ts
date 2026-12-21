import { describe, expect, it } from 'vitest';
import { withoutHtmlComments } from '../markdownScan';

/*
 * What an issue's text holds that GitHub shows: its HTML comments are
 * hidden, unless GitHub shows them as written.
 */
describe('withoutHtmlComments', () => {
  it('leaves out the comments GitHub hides, across lines too', () => {
    expect(withoutHtmlComments('<!-- hidden -->Crash<!--\nguidance\n--> on save.')).toBe(
      'Crash on save.',
    );
  });

  it('keeps an unclosed `<!--` and the text after it, as GitHub shows them', () => {
    const body = 'the parser chokes on `<!--` when\n<!-- left open\n\n1. open it\n2. save';
    expect(withoutHtmlComments(body)).toBe(body);
  });

  it('keeps a comment inside a fenced code block, removing those around it', () => {
    const body = '<!-- a -->Template:\n```html\n<!-- x -->\n```\n<!-- b -->Done';
    expect(withoutHtmlComments(body)).toBe('Template:\n```html\n<!-- x -->\n```\nDone');
    expect(withoutHtmlComments('~~~\n<!-- x -->\n')).toBe('~~~\n<!-- x -->\n');
  });

  it('keeps a comment inside a code span, as long as its backticks match', () => {
    expect(withoutHtmlComments('Use ``<!-- x -->` `` here<!-- gone -->.')).toBe(
      'Use ``<!-- x -->` `` here.',
    );
  });

  it('reads a backtick with no match as text, and a code span ends at a blank line', () => {
    expect(withoutHtmlComments("Don't ` <!-- gone -->ok")).toBe("Don't ` ok");
    expect(withoutHtmlComments('a `b\n\n<!-- gone -->c`')).toBe('a `b\n\nc`');
  });

  it('answers at once on input built against a scan, unmatched runs and opens', () => {
    const runs = Array.from({ length: 2000 }, (_, i) => '`'.repeat(i + 1)).join(' ');
    expect(withoutHtmlComments(runs + '<!-- gone -->')).toBe(runs);
    const opens = '<!--'.repeat(50_000);
    expect(withoutHtmlComments(opens)).toBe(opens);
  });
});
