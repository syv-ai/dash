import { describe, expect, it } from 'vitest';
import { lowerKeepingLength, matchRanges } from '../textMatch';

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
