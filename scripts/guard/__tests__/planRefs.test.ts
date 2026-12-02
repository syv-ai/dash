import { describe, expect, it } from 'vitest';
import { planRefsIn } from '../planRefs.mjs';

const matches = (text: string) => planRefsIn(text).map((r) => r.match);

describe('planRefsIn', () => {
  it.each([
    ['Every dev run logs memory (D206).', ['(D206)']],
    ['per D258/D264 the rail stays', ['D258', 'D264']],
    ['as the PR-review log says', ['PR-review log']],
    ['refactor plan step', ['refactor plan']],
    ['UI plan U2a fills it', ['UI plan']],
    ['only what Dash relies on is checked (C4).', ['(C4)']],
    ['Dash knows them [provisional, C5].', ['[provisional', ', C5]']],
    ['the S2/S3/H2/H3 runs', ['S2/S3/H2/H3']],
    [' H4: a language server is not an agent', ['H4:']],
    ['see docs/plans for it', ['docs/plans']],
  ])('finds the reference in %j', (text, expected) => {
    expect(matches(text)).toEqual(expected);
  });

  it.each([
    'binds ⌥F9 / ⇧⌥F9 on it',
    'Keyboard focus (Tab, F6) stays.',
    'or Shift+F10, the keyboard right-click',
    'Score field (R100) precedes the path.',
    "Where it sits: 'L15' or 'L15-18'",
    'é = U+00E9 = C3 A9',
    'DA1/DA2 answers',
    'issue #247 and ES2020',
  ])('leaves %j alone', (text) => {
    expect(matches(text)).toEqual([]);
  });
});
