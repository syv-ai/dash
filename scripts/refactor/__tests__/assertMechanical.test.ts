import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MOVE = resolve(__dirname, '../move.mjs');
const ASSERT = resolve(__dirname, '../assert-mechanical.mjs');

let tree: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd: tree,
    encoding: 'utf8',
  });
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(tree, rel)), { recursive: true });
  writeFileSync(join(tree, rel), text);
};
const node = (script: string, ...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd: tree, encoding: 'utf8' });
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-qm', message);
};

const FILES = 'src/renderer/features/files';

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), 'dash-assert-'));
  git('init', '-q');
  put('src/renderer/lib/a.ts', 'export const a = 1;\n');
  put(
    'src/renderer/lib/b.ts',
    "import { a } from './a';\nexport const b = () => import('./a').then(() => `${a}`);\n",
  );
  put(
    'src/renderer/lib/__tests__/b.test.ts',
    "vi.mock('../a');\nimport { b } from '../b';\nvoid b;\n",
  );
  commit('base');
  git('tag', 'base');
});

afterEach(() => rmSync(tree, { recursive: true, force: true }));

function moveA() {
  put(
    'scripts/refactor/maps/a.json',
    JSON.stringify({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] }),
  );
  const r = node(MOVE, 'scripts/refactor/maps/a.json');
  if (r.status !== 0) throw new Error(r.stderr);
  commit('move');
}

describe('assert-mechanical.mjs', () => {
  it('passes a pure move', () => {
    moveA();
    const r = node(ASSERT, 'base..HEAD');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('passes an import that prettier re-wrapped', () => {
    moveA();
    const b = join(tree, 'src/renderer/lib/b.ts');
    writeFileSync(
      b,
      readFileSync(b, 'utf8').replace('import { a } from', 'import {\n  a,\n} from'),
    );
    commit('wrap');
    expect(node(ASSERT, 'base..HEAD').status).toBe(0);
  });

  it('fails a diff with one changed statement and names the line', () => {
    moveA();
    const b = join(tree, 'src/renderer/lib/b.ts');
    writeFileSync(b, readFileSync(b, 'utf8').replace('export const b', 'export let b'));
    commit('edit');
    const r = node(ASSERT, 'base..HEAD');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/renderer/lib/b.ts:2: not an import change');
  });

  it('fails a specifier rewritten to another real file', () => {
    const t = join(tree, 'src/renderer/lib/__tests__/b.test.ts');
    writeFileSync(t, readFileSync(t, 'utf8').replace("vi.mock('../a')", "vi.mock('../b')"));
    commit('retarget');
    const r = node(ASSERT, 'base..HEAD');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(
      "src/renderer/lib/__tests__/b.test.ts:1: '../b' names src/renderer/lib/b.ts, but '../a' named src/renderer/lib/a.ts",
    );
  });

  it('fails an import rewritten to another real file', () => {
    put('src/renderer/lib/c.ts', 'export const a = 3;\n');
    commit('c');
    git('tag', '-f', 'base');
    const b = join(tree, 'src/renderer/lib/b.ts');
    writeFileSync(
      b,
      readFileSync(b, 'utf8').replace("import { a } from './a'", "import { a } from './c'"),
    );
    commit('retarget');
    expect(node(ASSERT, 'base..HEAD').status).toBe(1);
  });

  it('still fails when started through a symlinked path', () => {
    put('src/renderer/lib/d.ts', 'export const d = 4;\n');
    commit('add');
    const link = join(tree, 'linked-assert.mjs');
    symlinkSync(ASSERT, link);
    const r = node(link, 'base');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/renderer/lib/d.ts: added');
  });

  it('fails a vi.mock that names no file', () => {
    put('src/renderer/lib/__tests__/c.test.ts', "vi.mock('../gone');\n");
    commit('mock');
    const r = node(ASSERT, 'base..HEAD');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("src/renderer/lib/__tests__/c.test.ts:1: vi.mock('../gone');");
  });

  describe('imports that change shape', () => {
    const UI = 'src/renderer/ui';
    beforeEach(() => {
      put(`${UI}/Thing.tsx`, 'export const Thing = 1;\n');
      put(`${UI}/Other.tsx`, 'export const Other = 2;\n');
      put(`${UI}/index.ts`, "export { Other } from './Other';\nexport { Thing } from './Thing';\n");
      put(
        `${FILES}/View.tsx`,
        "import { Other, Thing } from '@renderer/ui';\nexport const v = [Thing, Other];\n",
      );
      put(
        `${UI}/Pop.tsx`,
        // Enough lines that git still sees the rename beside the rewritten import.
        "import * as PopoverPrimitive from '@radix-ui/react-popover';\nexport const P = PopoverPrimitive;\n" +
          ['root', 'trigger', 'content', 'anchor', 'arrow']
            .map((n) => `export const ${n} = PopoverPrimitive.${n};\n`)
            .join(''),
      );
      commit('ui');
      git('tag', '-f', 'base');
      put(
        'scripts/refactor/maps/ui.json',
        JSON.stringify({
          moves: {
            [`${UI}/Thing.tsx`]: `${FILES}/Thing.tsx`,
            [`${UI}/Pop.tsx`]: `${UI}/primitives/popover.tsx`,
          },
          barrels: [FILES],
          shim: `${UI}/index.ts`,
          radix: true,
        }),
      );
      const r = node(MOVE, 'scripts/refactor/maps/ui.json');
      if (r.status !== 0) throw new Error(r.stderr);
      commit('move');
    });

    it('passes a name split off a shim into its new home, and a Radix import on radix-ui', () => {
      expect(readFileSync(join(tree, `${FILES}/View.tsx`), 'utf8')).toBe(
        "import { Other } from '@renderer/ui';\nimport { Thing } from './Thing';\nexport const v = [Thing, Other];\n",
      );
      expect(readFileSync(join(tree, `${UI}/index.ts`), 'utf8')).toBe(
        "export { Other } from './Other';\n",
      );
      expect(readFileSync(join(tree, `${UI}/primitives/popover.tsx`), 'utf8')).toContain(
        "import { Popover as PopoverPrimitive } from 'radix-ui';",
      );
      const r = node(ASSERT, 'base..HEAD');
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    });

    it('fails a split import that binds another export', () => {
      const v = join(tree, `${FILES}/View.tsx`);
      writeFileSync(
        v,
        readFileSync(v, 'utf8').replace(
          "import { Thing } from './Thing';",
          "import { Other as Thing } from '@renderer/ui';",
        ),
      );
      commit('retarget');
      const r = node(ASSERT, 'base..HEAD');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${FILES}/View.tsx:1: not an import change: Thing names`);
    });

    it('fails a Radix import rewritten to another package', () => {
      const p = join(tree, `${UI}/primitives/popover.tsx`);
      writeFileSync(p, readFileSync(p, 'utf8').replace('{ Popover as', '{ Tooltip as'));
      commit('retarget');
      expect(node(ASSERT, 'base..HEAD').status).toBe(1);
    });
  });

  describe('a barrel whose names change', () => {
    const UI = 'src/renderer/ui';
    const barrel = (text: string) => {
      put(`${UI}/index.ts`, text);
      commit('barrel');
      return node(ASSERT, 'base..HEAD');
    };
    beforeEach(() => {
      put(`${UI}/a.ts`, 'export const x = 1;\n');
      put(`${UI}/evil.ts`, 'export const x = 2;\nexport const y = 3;\n');
      put(`${UI}/fx.ts`, "document.title = 'fx';\n");
      put(`${UI}/index.ts`, "export * from './a';\n");
      put(`${UI}/named/index.ts`, "export { x } from '../a';\n");
      commit('ui');
      git('tag', '-f', 'base');
    });

    it('fails a gained name that shadows a star export', () => {
      const r = barrel("export * from './a';\nexport { x } from './evil';\n");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${UI}/index.ts:1: not an import change: an \`export *\``);
    });

    it('fails a star export re-targeted beside a gained name', () => {
      const r = barrel("export * from './evil';\nexport { y } from './evil';\n");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${UI}/index.ts:1: not an import change`);
    });

    // A barrel may gain names, so it may load a module it did not; an
    // `export {} from` gains the load alone. Allowed: no binding changes.
    it('passes a barrel that gains a side-effect module', () => {
      put(`${UI}/named/index.ts`, "export { x } from '../a';\nexport {} from '../fx';\n");
      commit('fx');
      const r = node(ASSERT, 'base..HEAD');
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    });
  });

  it('fails an added file that is not a barrel', () => {
    put('src/renderer/lib/d.ts', 'export const d = 4;\n');
    commit('add');
    expect(node(ASSERT, 'base').stderr).toContain('src/renderer/lib/d.ts: added');
  });
});
