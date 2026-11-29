import { describe, it, expect } from 'vitest';
import { viewRowEndFits, viewRowMinPx } from '../viewRowFit';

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
    expect(viewRowEndFits(viewRowMinPx(tabs) - 8, tabs)).toBe(true);
  });
});

describe('viewRowMinPx', () => {
  it('is the tabs at their least, the empty middle, the row end and the gutter', () => {
    // Normal mode's labels measure 207 px (D176), plus the fixed 12 px inset.
    expect(viewRowMinPx(219)).toBe(219 + 8 + 32 + 8);
    expect(viewRowMinPx(219)).toBe(267);
  });
});
