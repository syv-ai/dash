import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatLint } from '../claude-hook.mjs';

// End to end through claude-hook.sh, as Claude Code runs it, against a small
// tree that uses the real rules.
const ROOT = resolve(__dirname, '../../..');
// As .claude/settings.json spells it: sh finds the hook's folder by its `/`, on Windows too.
const HOOK = `${ROOT}/scripts/guard/claude-hook.sh`;

let tree: string;

function put(rel: string, text: string, root = tree) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function runHook(file: string, tool = 'Edit') {
  const event = {
    hook_event_name: 'PostToolUse',
    tool_name: tool,
    tool_input: { file_path: file },
  };
  return spawnSync('sh', [HOOK], {
    input: JSON.stringify(event),
    encoding: 'utf8',
    env: { ...process.env, DASH_NODE: process.execPath },
  });
}

/** A tree on the real boundary rules, with `eslintConfig` as its eslint.config.mjs. */
function makeTree(eslintConfig: string) {
  const root = mkdtempSync(join(tmpdir(), 'dash-hook-'));
  put(
    '.dependency-cruiser.cjs',
    `module.exports = require(${JSON.stringify(join(ROOT, '.dependency-cruiser.cjs'))});\n`,
    root,
  );
  put('eslint.config.mjs', eslintConfig, root);
  copyFileSync(join(ROOT, 'tsconfig.json'), join(root, 'tsconfig.json'));
  put('src/main/main.ts', 'export const main = 1;\n', root);
  put('src/main/ipc/validate.ts', 'export const validate = 1;\n', root);
  return root;
}

beforeAll(() => {
  tree = makeTree(
    `export { default } from ${JSON.stringify(pathToFileURL(join(ROOT, 'eslint.config.mjs')).href)};\n`,
  );
});

afterAll(() => rmSync(tree, { recursive: true, force: true }));

describe('formatLint', () => {
  const at = (ruleId: string | null, message = 'm') => ({ ruleId, line: 3, column: 5, message });

  it('names each rule with its place', () => {
    const report = formatLint('src/renderer/a.tsx', [at('guard/effect', '[effect] no')]);
    expect(report).toContain('src/renderer/a.tsx:3:5 guard/effect: [effect] no');
  });

  it('is quiet on no message and on a parse error', () => {
    expect(formatLint('a.ts', [])).toBeNull();
    expect(formatLint('a.ts', [at(null)])).toBeNull();
  });
});

// Each run starts dependency-cruiser and eslint (about 1 s).
describe('claude-hook', { timeout: 30_000 }, () => {
  it('reports a renderer file that imports main', () => {
    const file = put(
      'src/renderer/a.ts',
      "import { main } from '../main/main';\nexport const a = main;\n",
    );
    const r = runHook(file, 'Write');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('no-renderer-to-main');
    expect(r.stderr).toContain('src/renderer/a.ts → src/main/main.ts');
  });

  it('still reports when started through a symlinked path', () => {
    const file = put(
      'src/renderer/d.ts',
      "import { main } from '../main/main';\nexport const d = main;\n",
    );
    const link = join(tree, 'linked-hook.mjs');
    symlinkSync(join(ROOT, 'scripts/guard/claude-hook.mjs'), link);
    const r = spawnSync(process.execPath, [link], {
      input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: file } }),
      encoding: 'utf8',
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('no-renderer-to-main');
  });

  it('reports a React effect in a feature component', () => {
    const file = put(
      'src/renderer/features/tasks/Effect.tsx',
      "import { useEffect } from 'react';\nexport function Effect() {\n  useEffect(() => {}, []);\n  return null;\n}\n",
    );
    const r = runHook(file, 'Write');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Effect.tsx:3:3 guard/effect');
  });

  it('reports window.electronAPI in a component', () => {
    const file = put(
      'src/renderer/features/tasks/Ipc.tsx',
      'export function Ipc() {\n  void window.electronAPI.getProjects();\n  return null;\n}\n',
    );
    const r = runHook(file);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('guard/ipc');
  });

  it('reports Web Storage outside platform/', () => {
    const file = put(
      'src/renderer/features/tasks/stored.ts',
      "export const stored = () => localStorage.getItem('x');\n",
    );
    const r = runHook(file);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('platform/only');
  });

  it('reports a regex that backtracks super-linearly', () => {
    const file = put('src/main/ipc/heredoc.ts', 'export const line = /^(\\w+)=\\s*(.*)\\s*$/;\n');
    const r = runHook(file);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('ipc/heredoc.ts:1:29 regexp/no-super-linear-backtracking');
  });

  it('reports a regex that backtracks super-linearly in a script', () => {
    const file = put('scripts/heredoc.mjs', 'export const line = /^(\\w+)=\\s*(.*)\\s*$/;\n');
    const r = runHook(file);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('scripts/heredoc.mjs:1:29 regexp/no-super-linear-backtracking');
  });

  it('passes a file eslint ignores', () => {
    const file = put(
      'src/renderer/scratch.config.ts',
      'export const x = () => window.electronAPI.getProjects();\n',
    );
    expect(runHook(file).status).toBe(0);
  });

  it('passes a file that does not parse yet', () => {
    const file = put('src/renderer/features/tasks/Half.tsx', 'export function Half( {\n');
    const r = runHook(file);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
  });

  it('still reports the boundary check when the lint check cannot run', () => {
    const broken = makeTree("throw new Error('broken config');\n");
    try {
      const file = put(
        'src/renderer/a.ts',
        "import { main } from '../main/main';\nexport const a = main;\n",
        broken,
      );
      const r = runHook(file);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('no-renderer-to-main');
      expect(r.stderr).toContain('Lint hook could not run: broken config');
      expect(r.stderr).not.toContain('    at ');
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  });

  it('passes an edit with no crossing import', () => {
    expect(runHook(put('src/renderer/b.ts', 'export const b = 1;\n')).status).toBe(0);
  });

  it('passes an import inside the same module', () => {
    const file = put(
      'src/main/ipc/c.ts',
      "import { validate } from './validate';\nexport const c = validate;\n",
    );
    expect(runHook(file).status).toBe(0);
  });

  it('passes a file that is not code without running the check', () => {
    expect(runHook(put('docs/notes.md', '# notes\n')).status).toBe(0);
  });

  it('passes a code file outside the roots eslint lints', () => {
    const file = put('heredoc.mjs', 'export const line = /^(\\w+)=\\s*(.*)\\s*$/;\n');
    const r = runHook(file);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
  });
});
