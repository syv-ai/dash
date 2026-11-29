import { describe, expect, it } from 'vitest';
import type { IBuffer } from '@xterm/xterm';
import { linkText, linkTextIsTarget } from '../oscLink';

describe('linkTextIsTarget: an OSC 8 link opens without asking', () => {
  it('when its text is its URL', () => {
    expect(linkTextIsTarget('https://example.com/a?b=1', 'https://example.com/a?b=1')).toBe(true);
  });

  it('when its text is the URL without its scheme, or but for a trailing slash', () => {
    expect(linkTextIsTarget('example.com/docs', 'https://example.com/docs')).toBe(true);
    expect(linkTextIsTarget('http://example.com', 'https://example.com/')).toBe(true);
    expect(linkTextIsTarget(' example.com ', 'https://example.com')).toBe(true);
  });

  it('not when its text names something else', () => {
    expect(linkTextIsTarget('https://bank.com', 'https://evil.example/bank.com')).toBe(false);
    expect(linkTextIsTarget('the docs', 'https://example.com/docs')).toBe(false);
    expect(linkTextIsTarget('example.com', 'https://example.com.evil.example')).toBe(false);
  });

  it('not when it shows no text, or only part of the URL', () => {
    expect(linkTextIsTarget('', 'https://example.com')).toBe(false);
    expect(linkTextIsTarget('example.com/do', 'https://example.com/docs')).toBe(false);
  });
});

describe('linkText', () => {
  it("reads the cells a link's 1-based range covers, both ends in", () => {
    const calls: unknown[] = [];
    const buffer = {
      getLine: (y: number) => ({
        translateToString: (trim: boolean, start: number, end: number) => {
          calls.push([y, trim, start, end]);
          return 'see the docs here'.slice(start, end);
        },
      }),
    } as unknown as IBuffer;
    expect(linkText(buffer, { start: { x: 5, y: 3 }, end: { x: 12, y: 3 } })).toBe('the docs');
    expect(calls).toEqual([[2, true, 4, 12]]);
  });

  it('is empty when the line is gone', () => {
    const buffer = { getLine: () => undefined } as unknown as IBuffer;
    expect(linkText(buffer, { start: { x: 1, y: 1 }, end: { x: 4, y: 1 } })).toBe('');
  });
});
