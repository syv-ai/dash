import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { PLATFORM_ONLY_RULES } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });

/** The rule's findings on a snippet of renderer code. */
function findings(code: string): number {
  const messages = linter.verify(
    code,
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      plugins: { platform: { rules: { only: builtinRules.get('no-restricted-syntax')! } } },
      rules: { 'platform/only': ['error', ...PLATFORM_ONLY_RULES] },
    },
    'x.ts',
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.length;
}

describe('platform/only', () => {
  it.each([
    'localStorage.getItem("k");',
    'window.localStorage.setItem("k", "v");',
    'sessionStorage.clear();',
    'const s = { storage: localStorage };',
    'const t = setInterval(() => {}, 1000);',
    'window.setInterval(tick, 50);',
    'let t: ReturnType<typeof setInterval>;',
    "window['localStorage'].getItem('k');",
    'window[`sessionStorage`].clear();',
    "globalThis['setInterval'](tick, 50);",
    'const s = { localStorage };',
    'const { localStorage: ls } = window;',
    'const { setInterval: tick } = globalThis;',
  ])('flags Web Storage or an interval: %s', (code) => {
    expect(findings(code)).toBe(1);
  });

  it.each([
    'storage.get(LIMITS_EXPECTED);',
    'storage.set(editorTabsKey("t1"), layout);',
    'const off = clock.every(1000, tick);',
    'const off = clock.after(500, done);',
    'setTimeout(done, 0);',
    'const seen = { localStorage: true, sessionStorage: false };',
    "const k = settings['storage'];",
    'const v = window[`${name}`];',
  ])('lets platform storage and the clock through: %s', (code) => {
    expect(findings(code)).toBe(0);
  });
});
