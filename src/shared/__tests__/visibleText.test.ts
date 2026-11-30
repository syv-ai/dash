import { describe, expect, it } from 'vitest';
import { visibleText } from '../visibleText';

describe('visibleText', () => {
  it.each([
    ['bidi overrides and isolates', 'inv‮fdp.html⁦', 'invfdp.html'],
    ['control characters and line separators', 'a\u0007b c ', 'abc'],
    ['zero-width characters', 'a​b‍c﻿', 'abc'],
    ['blank letters', 'aㅤbᅟcᅠd⠀eﾠ', 'abcde'],
    ['surrounding whitespace', '  name \n', 'name'],
  ])('strips %s', (_, raw, shown) => {
    expect(visibleText(raw, 100)).toBe(shown);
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
