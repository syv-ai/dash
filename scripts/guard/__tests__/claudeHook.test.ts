import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// End to end through claude-hook.sh, as Claude Code runs it, against a small
// tree that uses the real rules.
const ROOT = resolve(__dirname, '../../..');
const HOOK = join(ROOT, 'scripts/guard/claude-hook.sh');

let tree: string;

function put(rel: string, text: string) {
  const file = join(tree, rel);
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

beforeAll(() => {
  tree = mkdtempSync(join(tmpdir(), 'dash-hook-'));
  put(
    '.dependency-cruiser.cjs',
    `module.exports = require(${JSON.stringify(join(ROOT, '.dependency-cruiser.cjs'))});\n`,
  );
  copyFileSync(join(ROOT, 'tsconfig.json'), join(tree, 'tsconfig.json'));
  put('src/main/main.ts', 'export const main = 1;\n');
  put('src/main/ipc/validate.ts', 'export const validate = 1;\n');
  put(
    'src/renderer/legacy.ts',
    "import { main } from '../main/main';\nexport const legacy = main;\n",
  );
  put(
    '.dependency-cruiser-known-violations.json',
    JSON.stringify([
      {
        type: 'dependency',
        from: 'src/renderer/legacy.ts',
        to: 'src/main/main.ts',
        rule: { severity: 'error', name: 'no-renderer-to-main' },
      },
    ]),
  );
});

afterAll(() => rmSync(tree, { recursive: true, force: true }));

// Each run starts dependency-cruiser (about 2 s).
describe.skipIf(process.platform === 'win32')('claude-hook', { timeout: 30_000 }, () => {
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

  it('passes a violation the baseline knows', () => {
    expect(runHook(join(tree, 'src/renderer/legacy.ts')).status).toBe(0);
  });

  it('passes a file outside src/ without running the check', () => {
    expect(runHook(put('docs/notes.md', '# notes\n')).status).toBe(0);
  });
});
