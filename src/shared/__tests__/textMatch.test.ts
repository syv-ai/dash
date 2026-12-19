import { describe, expect, it } from 'vitest';
import { lowerKeepingLength, matchRanges, snippetAround } from '../textMatch';

const marked = (text: string, ranges: readonly { start: number; end: number }[]) =>
  ranges.map((r) => text.slice(r.start, r.end));

describe('matchRanges', () => {
  it('finds every occurrence, case ignored', () => {
    const text = 'Fix the fix, then FIX it';
    expect(marked(text, matchRanges(text, 'fix'))).toEqual(['Fix', 'fix', 'FIX']);
  });

  it('takes the query as a fixed string, trimmed', () => {
    expect(matchRanges('a.b axb', ' a.b ')).toEqual([{ start: 0, end: 3 }]);
  });

  it('never overlaps two matches', () => {
    expect(matchRanges('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
  });

  it('marks the right letters after a character that grows when lowercased', () => {
    const text = 'İstanbul notes';
    expect(marked(text, matchRanges(text, 'notes'))).toEqual(['notes']);
  });

  it('finds nothing for a blank query', () => {
    expect(matchRanges('anything', '  ')).toEqual([]);
  });
});

describe('lowerKeepingLength', () => {
  it('lowercases without changing the length', () => {
    for (const s of ['docs/İstanbul/notes.md', 'ÀÉ𐐀x', 'Straße']) {
      expect(lowerKeepingLength(s)).toHaveLength(s.length);
    }
    expect(lowerKeepingLength('ABC')).toBe('abc');
  });
});

describe('snippetAround', () => {
  it('keeps a short text whole, its match marked', () => {
    const snippet = snippetAround('One line about tokens.', 'token');
    expect(snippet.text).toBe('One line about tokens.');
    expect(marked(snippet.text, snippet.ranges)).toEqual(['token']);
  });

  it('cuts a long text to a window round the first match, marked with ellipses', () => {
    const text = `${'a'.repeat(200)} needle ${'b'.repeat(200)}`;
    const snippet = snippetAround(text, 'needle', 40);
    expect(snippet.text.length).toBeLessThanOrEqual(42);
    expect(snippet.text.startsWith('…')).toBe(true);
    expect(snippet.text.endsWith('…')).toBe(true);
    expect(marked(snippet.text, snippet.ranges)).toEqual(['needle']);
  });

  it('starts at the text when the match is near its start', () => {
    const snippet = snippetAround(`needle ${'b'.repeat(200)}`, 'needle', 40);
    expect(snippet.text.startsWith('needle')).toBe(true);
    expect(snippet.ranges[0]).toEqual({ start: 0, end: 6 });
  });

  it('reads as one line', () => {
    expect(snippetAround('first\n\n  second token', 'token').text).toBe('first second token');
  });

  it('is the text from its start when nothing matches', () => {
    const snippet = snippetAround(`${'a'.repeat(100)}`, 'zzz', 40);
    expect(snippet.ranges).toEqual([]);
    expect(snippet.text).toBe(`${'a'.repeat(40)}…`);
  });
});
