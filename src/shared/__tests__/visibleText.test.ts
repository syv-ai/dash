import { describe, expect, it } from 'vitest';
import { visibleText } from '../visibleText';

describe('visibleText', () => {
  it.each([
    ['bidi overrides and isolates', 'inv‮fdp.html⁦', 'invfdp.html'],
    ['control characters and line separators', 'a\u0007b c ', 'abc'],
    ['zero-width characters', 'a​b‍c﻿', 'abc'],
    ['blank letters', 'aㅤbᅟcᅠd⠀eﾠ', 'abcde'],
    ['surrounding whitespace', '  name \n', 'name'],
    ['a combining grapheme joiner', 'Sl\u034Fack', 'Slack'],
    ['a variation selector', 'a\uFE0Fb', 'ab'],
    ['a Khmer inherent vowel', 'a\u17B4b', 'ab'],
    ['a Mongolian variation selector', 'a\u180Bb', 'ab'],
    ['a supplementary variation selector', 'a\u{E0100}b', 'ab'],
    ['lone surrogates', 'a\uD800b\uDC00c', 'abc'],
  ])('strips %s', (_, raw, shown) => {
    expect(visibleText(raw, 100)).toBe(shown);
  });

  it('collapses a run of spaces, Unicode spaces too, so an extension can’t be pushed out of view', () => {
    expect(visibleText(`report.pdf${' '.repeat(200)}.html`, 100)).toBe('report.pdf .html');
    expect(visibleText('a\u2003\u2003\u00A0b\u3000 c', 100)).toBe('a b c');
  });

  it('caps a grapheme heavy with combining marks by length too', () => {
    const shown = visibleText(`a${'\u0301'.repeat(500)}b`, 10);
    expect(shown.length).toBeLessThanOrEqual(41);
    expect(shown.endsWith('…')).toBe(true);
  });

  it('keeps text that is all visible', () => {
    expect(visibleText('Visual Studio Code', 100)).toBe('Visual Studio Code');
  });

  it('caps by grapheme and marks the cut', () => {
    expect(visibleText('abcdef', 3)).toBe('abc…');
    // `é` as e + combining acute, and a flag, are one grapheme each.
    expect(visibleText('ééé', 2)).toBe('éé…');
    expect(visibleText('🇩🇰🇩🇰🇩🇰', 2)).toBe('🇩🇰🇩🇰…');
  });

  it('leaves text at the cap whole', () => {
    expect(visibleText('abc', 3)).toBe('abc');
  });
});
