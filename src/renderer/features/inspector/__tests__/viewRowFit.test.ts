import { describe, it, expect } from 'vitest';
import { listLeastPx, viewRowEndFits } from '../viewRowFit';

describe('viewRowEndFits', () => {
  // The row: the tabs and the end (Details). Its end needs the empty
  // middle's padding (8) and the end itself (32) beside the tabs at their least.
  const tabs = 219;
  const least = tabs + 8 + 32;

  it('shows the end while it fits beside the tabs at their least', () => {
    expect(viewRowEndFits(least, tabs)).toBe(true);
    expect(viewRowEndFits(least + 500, tabs)).toBe(true);
  });

  it('drops the end once it no longer fits', () => {
    expect(viewRowEndFits(least - 1, tabs)).toBe(false);
    expect(viewRowEndFits(tabs, tabs)).toBe(false);
  });

  it('takes half a pixel of slack for fractional layout widths', () => {
    expect(viewRowEndFits(least - 0.5, tabs)).toBe(true);
    expect(viewRowEndFits(least - 0.6, tabs)).toBe(false);
  });

  it('always fits the end at the least width the sidebar is kept at', () => {
    for (const reviewing of [false, true]) {
      expect(viewRowEndFits(listLeastPx(tabs, reviewing) - 8, tabs)).toBe(true);
    }
  });
});

describe('listLeastPx', () => {
  it('is what the views need where the tabs need less, review mode the wider', () => {
    // Five views' icons, with the fixed 12 px inset.
    expect(listLeastPx(180, false)).toBe(240);
    expect(listLeastPx(180, true)).toBe(320);
  });

  it('is the tabs at their least, the empty middle, the row end and the gutter, where that is more', () => {
    expect(listLeastPx(219, false)).toBe(267);
    expect(listLeastPx(300, true)).toBe(348);
  });
});
