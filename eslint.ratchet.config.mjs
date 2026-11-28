// The counted renderer rules only (scripts/guard/selectors.mjs), for
// `pnpm lint:ratchet`. No type information, so it is fast. Each rule is core
// `no-restricted-syntax` under its own name, so each keeps its own file scope
// (one `no-restricted-syntax` entry per file would override the others).
import tseslint from 'typescript-eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import { COUNTED } from './scripts/guard/selectors.mjs';

const restricted = builtinRules.get('no-restricted-syntax');
const names = Object.keys(COUNTED);

export default [
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser, sourceType: 'module' },
    // Count every site: an eslint-disable comment does not hide one from the
    // ratchet, and comments naming rules this config lacks are not errors.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    plugins: { ratchet: { rules: Object.fromEntries(names.map((n) => [n, restricted])) } },
  },
  ...names.map((name) => ({
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: COUNTED[name].ignores,
    rules: { [`ratchet/${name}`]: ['warn', COUNTED[name].rule] },
  })),
];
