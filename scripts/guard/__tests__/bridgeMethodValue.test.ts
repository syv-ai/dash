import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { BRIDGE_METHOD_VALUE_RULES } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });

/** The rule's findings on a snippet of renderer code. */
function findings(code: string): number {
  const messages = linter.verify(
    code,
    {
      files: ['**/*.tsx'],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
      plugins: { bridge: { rules: { 'method-value': builtinRules.get('no-restricted-syntax')! } } },
      rules: { 'bridge/method-value': ['error', ...BRIDGE_METHOD_VALUE_RULES] },
    },
    'x.tsx',
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.length;
}

describe('bridge/method-value', () => {
  it.each([
    'const b = <Button onClick={ipc().autoUpdateCheck} />;',
    'items.forEach(ipc().ptyKill);',
    'const check = window.electronAPI.autoUpdateCheck;',
    'void promise.then(ipc().getProjects);',
    'const b = <Button onClick={ipc().invoke} />;',
    'const send = window.electronAPI.send;',
  ])('flags a bridge method used as a value: %s', (code) => {
    expect(findings(code)).toBe(1);
  });

  it.each([
    'const b = <Button onClick={() => ipc().autoUpdateCheck()} />;',
    'void ipc().getProjects();',
    'window.electronAPI.pushSettings?.({ isDark: true });',
    "const b = <Button onClick={() => ipc().invoke('autoUpdate:check')} />;",
    "ipc().send('settings:push', { isDark: true });",
    'const off = ipc().on("task:changed", () => {});',
    'type R = ReturnType<typeof window.electronAPI.getProjects>;',
  ])('lets a call or a type through: %s', (code) => {
    expect(findings(code)).toBe(0);
  });
});
