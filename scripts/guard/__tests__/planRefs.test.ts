import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { noPlanRefsRule, planRefsIn, scriptLineTexts } from '../planRefs.mjs';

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
    ['races: start, attach (T1–T5)', ['(T1–T5)']],
    ['the rail (H2-H4) stays', ['(H2-H4)']],
    ['The open PRs a branch can review (spec Revision 3): from it', ['spec Revision 3']],
    ['per spec rev. 4', ['spec rev. 4']],
    ['the checkout when it is not (spec\n *  Revision 3).', ['spec\n *  Revision 3']],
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
    'as the LSP spec 3.17 says',
    'per the spec, a revision 2 file is read as is',
    'RFC 9110, the HTTP spec',
  ])('leaves %j alone', (text) => {
    expect(matches(text)).toEqual([]);
  });
});

const linter = new Linter({ configType: 'flat' });

/** The references the rule reports in `code`. */
function reported(code: string): string[] {
  const messages = linter.verify(
    code,
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      plugins: { comments: { rules: { 'no-plan-refs': noPlanRefsRule } } },
      rules: { 'comments/no-plan-refs': 'error' },
    },
    'src/a.test.ts',
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => /"(.+?)"/.exec(m.message)![1]!);
}

describe('comments/no-plan-refs', () => {
  it('reports a reference in a comment', () => {
    expect(reported('// per D206\nconst a = 1;')).toEqual(['D206']);
  });

  it.each([
    ["it('keeps the rail (D206)', () => {});", '(D206)'],
    ["describe('the rail, per D258', () => {});", 'D258'],
    ['test(`H4: a language server`, () => {});', 'H4:'],
    ["it.each([1])('rests (B1) on %s', () => {});", '(B1)'],
    ["describe.skip('the refactor plan', () => {});", 'refactor plan'],
  ])('reports a reference in a test title: %s', (code, match) => {
    expect(reported(code)).toEqual([match]);
  });

  it('leaves other strings and calls alone', () => {
    expect(reported("const id = 'D206'; label('(B1)'); it(name, () => {});")).toEqual([]);
  });
});

describe('scriptLineTexts', () => {
  it.each([
    ["  it('keeps the rail (D206)', () => {", ['keeps the rail (D206)']],
    ['describe.skip("the rail", () => { // per D258', ['per D258', 'the rail']],
    ["  it.each([1, 2])('rests on %s', (n) => {", ['rests on %s']],
    ['test(`H4: a server`, () => {});', ['H4: a server']],
    ["const label = 'D206';", []],
  ])('reads %j as %j', (line, texts) => {
    expect(scriptLineTexts(line)).toEqual(texts);
  });
});
