import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { RAW_ELEMENT_OWNERS, RENDERER_RULES } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });

// The raw-element rules as eslint.config.mjs applies them: each with its own
// file scope, so the owner's exemption is judged by path.
const raw = Object.entries(RENDERER_RULES).filter(([name]) => name.startsWith('raw-'));
const config: Linter.Config[] = [
  {
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: {
      guard: {
        rules: Object.fromEntries(
          raw.map(([name]) => [name, builtinRules.get('no-restricted-syntax')!]),
        ),
      },
    },
  },
  ...raw.map(([name, { rule, ignores }]) => ({
    files: ['src/renderer/**/*.tsx'],
    ignores,
    rules: { [`guard/${name}`]: ['error', rule] } as Linter.RulesRecord,
  })),
];

/** The messages the raw-element rules raise on a snippet in `file`. */
function findings(code: string, file: string): string[] {
  const messages = linter.verify(code, config, file);
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.message);
}

const elements = Object.keys(RAW_ELEMENT_OWNERS) as (keyof typeof RAW_ELEMENT_OWNERS)[];
const snippet = (element: string) => `export const X = () => <${element} />;`;

describe('guard/raw-*', () => {
  it.each(elements)('flags a raw <%s> in a feature, naming its primitive', (element) => {
    expect(findings(snippet(element), 'src/renderer/features/x/View.tsx')).toEqual([
      expect.stringContaining(RAW_ELEMENT_OWNERS[element].primitive),
    ]);
  });

  it.each(elements.filter((e) => RAW_ELEMENT_OWNERS[e].file))(
    'lets <%s> through in its own primitive',
    (element) => {
      expect(findings(snippet(element), RAW_ELEMENT_OWNERS[element].file!)).toEqual([]);
    },
  );

  it('flags a raw control in a primitive that does not own it', () => {
    expect(findings(snippet('button'), 'src/renderer/ui/primitives/badge.tsx')).toHaveLength(1);
    expect(findings(snippet('input'), 'src/renderer/ui/primitives/button.tsx')).toHaveLength(1);
    expect(findings(snippet('select'), 'src/renderer/ui/primitives/select.tsx')).toHaveLength(1);
  });

  it.each([
    "const Comp = 'button';",
    "const Comp = asChild ? Slot.Root : 'button';",
    "const Tag = href && 'a';",
    "const Tag: React.ElementType = 'input' as const;",
    "function Row({ as: Tag = 'button' }) { return <Tag />; }",
    "function Row({ Comp = 'textarea' }) { return <Comp />; }",
    "let Tag; Tag = 'select';",
    "createElement('button');",
    "React.createElement('a', { href });",
  ])('flags a raw control as an element type: %s', (code) => {
    expect(findings(code, 'src/renderer/features/x/View.tsx')).toHaveLength(1);
  });

  it.each(["const Comp = asChild ? Slot.Root : 'button';", "createElement('button');"])(
    'lets the owner bind its own element type: %s',
    (code) => {
      expect(findings(code, RAW_ELEMENT_OWNERS.button.file)).toEqual([]);
    },
  );

  it.each([
    'export const X = () => <Button type="button" role="button" />;',
    "const props = { type: 'button', role: 'link' };",
    "function Row({ as = 'button' }) { return as; }",
    "const KIND = 'button';",
    "const label = 'a';",
    "type Place = 'button' | 'note';",
    "if (variant === 'button') go();",
    "createElement(Button, { type: 'button' });",
  ])('lets an ordinary string through: %s', (code) => {
    expect(findings(code, 'src/renderer/features/x/View.tsx')).toEqual([]);
  });

  it('lets the primitives and Radix parts through', () => {
    const code = 'export const X = () => <><Button /><Select.Trigger /><label /></>;';
    expect(findings(code, 'src/renderer/features/x/View.tsx')).toEqual([]);
  });
});
