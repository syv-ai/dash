import { expect, it } from 'vitest';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { CLAUDE_WORDS_RULE } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });
const findings = (code: string) =>
  linter.verify(
    code,
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      rules: { 'no-restricted-syntax': ['error', CLAUDE_WORDS_RULE] },
    },
    'x.ts',
  ).length;

it.each([
  "hints.some((hint) => hint.action === 'close')",
  "hints.some(({ action }) => action === 'close')",
  '/^Permission/.test(panel.title)',
  "panel.title.startsWith('Settings')",
  '/^Copy link$/.exec(option.label)',
])('flags %s', (code) => expect(findings(code)).toBe(1));

it.each([
  "hints.some(({ does }) => does === 'close')",
  'option.label === opened',
  '/x/.test(draft)',
  'names.map((panel) => panel.title)',
])('leaves %s', (code) => expect(findings(code)).toBe(0));
