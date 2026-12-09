import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { RENDERER_RULES } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });

const { rule, ignores } = RENDERER_RULES['native-title'];
const config: Linter.Config[] = [
  {
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { guard: { rules: { 'native-title': builtinRules.get('no-restricted-syntax')! } } },
  },
  {
    files: ['src/renderer/**/*.tsx'],
    ignores,
    rules: { 'guard/native-title': ['error', rule] },
  },
];

function findings(element: string, file = 'src/renderer/features/x/View.tsx'): string[] {
  const messages = linter.verify(`export const X = () => ${element};`, config, file);
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.message);
}

describe('guard/native-title', () => {
  it.each([
    '<span title="Full path">a/b</span>',
    '<div className="truncate" title={path} />',
    '<a href="x" title={`Open ${name}`} />',
    '<svg title="Icon" />',
  ])('flags a title on a DOM element, naming Tooltip: %s', (element) => {
    expect(findings(element)).toEqual([expect.stringContaining('Tooltip')]);
  });

  it.each([
    '<IconButton title="Settings" />',
    '<FormSection title="Sessions" />',
    '<Primitive.Root title="x" />',
    '<iframe title="HTML preview" />',
    '<span aria-label="Full path">a/b</span>',
  ])("leaves a component's title prop and an iframe's name alone: %s", (element) => {
    expect(findings(element)).toEqual([]);
  });

  it('lets tests through', () => {
    expect(findings('<span title="x" />', 'src/renderer/features/x/__tests__/a.test.tsx')).toEqual(
      [],
    );
  });
});
