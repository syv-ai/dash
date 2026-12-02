import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { throughAliasRule } from '../relativeImports.mjs';

const linter = new Linter({ configType: 'flat' });

/** The rule's messages on one import, made from `file`. */
function findings(file: string, code: string): string[] {
  const messages = linter.verify(
    code,
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      plugins: { imports: { rules: { 'through-alias': throughAliasRule } } },
      rules: { 'imports/through-alias': 'error' },
    },
    file,
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.message);
}

describe('imports/through-alias', () => {
  it.each([
    [
      'src/main/control/dashctl.ts',
      "import { q } from '../../shared/shellQuote';",
      '@shared/shellQuote',
    ],
    [
      'src/main/lsp/a.ts',
      "import { broadcast } from '../utils/broadcast';",
      '@main/utils/broadcast',
    ],
    ['src/main/window.ts', "import { x } from './utils/navigation';", '@main/utils/navigation'],
    ['src/main/control/a.ts', "export { y } from '../services/git';", '@main/services/git'],
    ['src/main/services/session/a.ts', "import { z } from '../git';", '@main/services/git'],
    [
      'src/main/services/claude/update/a.ts',
      "import { h } from '../hookSettings';",
      '@main/services/claude/hookSettings',
    ],
    [
      'src/main/services/claude/a.ts',
      "import { r } from './update/run';",
      '@main/services/claude/update/run',
    ],
    ['src/main/services/git/a.ts', "const m = import('../../utils/x');", '@main/utils/x'],
    ['src/main/devMemory.ts', "import { x } from './lsp/index';", '@main/lsp'],
    [
      'src/main/ipc/__tests__/a.test.ts',
      "import { p } from '../../control/accessPrompt';",
      '@main/control/accessPrompt',
    ],
    [
      'src/main/control/__tests__/a.test.ts',
      "vi.mock('../../db/client', () => ({}));",
      '@main/db/client',
    ],
    [
      'src/main/ipc/__tests__/a.test.ts',
      "vi.doMock('../../utils/broadcast');",
      '@main/utils/broadcast',
    ],
  ])('flags a relative import into another module from %s', (file, code, alias) => {
    const [message] = findings(file, code);
    expect(message).toContain(`import it as ${alias}`);
  });

  it.each([
    ['src/main/utils/__tests__/a.test.ts', "import { x } from '../broadcast';"],
    ['src/main/services/session/pty/a.ts', "import { x } from '../ptyManager';"],
    ['src/main/control/capabilities/a.ts', "import { x } from '../registry';"],
    ['src/main/control/a.ts', "import { x } from '@shared/shellQuote';"],
    ['src/main/ipc/__tests__/a.test.ts', "vi.mock('../gitIpc');"],
    ['src/renderer/a.ts', "import { x } from '../shared/y';"],
  ])('lets an import within its module, or by alias, through: %s', (file, code) => {
    expect(findings(file, code)).toEqual([]);
  });
});
