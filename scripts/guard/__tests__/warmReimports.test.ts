import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { warmReimportsRule } from '../warmReimports.mjs';

const linter = new Linter({ configType: 'flat' });

function findings(...lines: string[]): string[] {
  const messages = linter.verify(
    lines.join('\n'),
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      plugins: { imports: { rules: { 'warm-reimports': warmReimportsRule } } },
      rules: { 'imports/warm-reimports': 'error' },
    },
    'src/renderer/features/a/__tests__/store.test.ts',
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.message);
}

const RESET = 'beforeEach(async () => { vi.resetModules();';
const STORE = "await import('../store'); });";

describe('imports/warm-reimports', () => {
  it.each([
    ['nothing static', []],
    ['a type-only import', ["import type { Store } from '../store';"]],
    ['only inline type names', ["import { type Store } from '../store';"]],
    ['another module', ["import { x } from '@renderer/lib';"]],
  ])('flags a module re-imported after a reset with %s', (_what, imports) => {
    const [message, ...rest] = findings(...imports, RESET, STORE);
    expect(message).toContain('Re-imported here: ../store.');
    expect(rest).toEqual([]);
  });

  it('names every candidate, not the first as the answer, when a dependency is re-imported first', () => {
    const [message, ...rest] = findings(RESET, "await import('../dep');", STORE);
    expect(message).toContain('the module under test, the one that reaches the others');
    expect(message).toContain('Re-imported here: ../dep, ../store.');
    expect(rest).toEqual([]);
  });

  it('asks for the module under test, not a shared one the file also re-imports', () => {
    const code = [RESET, "await import('@renderer/platform');", STORE];
    expect(findings("import '@renderer/platform';", ...code)).toHaveLength(1);
    expect(findings("import '../store';", ...code)).toEqual([]);
  });

  it('takes an aliased module where the file re-imports no relative one', () => {
    const code = [RESET, "await import('@renderer/state/projects'); });"];
    expect(findings(...code)).toHaveLength(1);
    expect(findings("import '@renderer/state/projects';", ...code)).toEqual([]);
  });

  it.each([
    ['no reset', ['beforeEach(async () => {', STORE]],
    ['a package re-imported', [RESET, "await import('zustand'); });"]],
    ['a mock declared late', [RESET, "vi.doMock('../dep', () => ({}));", STORE]],
  ])('leaves a file with %s alone', (_what, code) => {
    expect(findings(...code)).toEqual([]);
  });
});
