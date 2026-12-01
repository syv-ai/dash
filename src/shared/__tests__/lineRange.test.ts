import { describe, expect, it } from 'vitest';
import { lineSpan } from '../lineRange';
import { parseLines } from '../showFile';

describe('lineSpan', () => {
  it('is one line or a range, low to high', () => {
    expect(lineSpan({ start: 12, end: 12 })).toBe('12');
    expect(lineSpan({ start: 12, end: 18 })).toBe('12-18');
    expect(lineSpan({ start: 18, end: 12 })).toBe('12-18');
  });

  it('reads back with parseLines', () => {
    expect(parseLines(lineSpan({ start: 3, end: 7 }))).toEqual({ start: 3, end: 7 });
  });
});
