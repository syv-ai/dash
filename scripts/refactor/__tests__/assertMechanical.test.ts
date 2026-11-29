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
    // The shim: blocks may not re-export a file that moved into a feature.
    const SHIM = `${UI}/blocks`;
    beforeEach(() => {
      put(`${SHIM}/Thing.tsx`, 'export const Thing = 1;\n');
      put(`${SHIM}/Other.tsx`, 'export const Other = 2;\n');
      put(
        `${SHIM}/index.ts`,
        "export { Other } from './Other';\nexport { Thing } from './Thing';\n",
      );
      put(
        `${FILES}/View.tsx`,
        "import { Other, Thing } from '@renderer/ui/blocks';\nexport const v = [Thing, Other];\n",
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
            [`${SHIM}/Thing.tsx`]: `${FILES}/Thing.tsx`,
            [`${UI}/Pop.tsx`]: `${UI}/primitives/popover.tsx`,
          },
          barrels: [FILES],
          shim: `${SHIM}/index.ts`,
          radix: true,
        }),
      );
      const r = node(MOVE, 'scripts/refactor/maps/ui.json');
      if (r.status !== 0) throw new Error(r.stderr);
      commit('move');
    });

    it('passes a name split off a shim into its new home, and a Radix import on radix-ui', () => {
      expect(readFileSync(join(tree, `${FILES}/View.tsx`), 'utf8')).toBe(
        "import { Other } from '@renderer/ui/blocks';\nimport { Thing } from './Thing';\nexport const v = [Thing, Other];\n",
      );
      expect(readFileSync(join(tree, `${SHIM}/index.ts`), 'utf8')).toBe(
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
          "import { Other as Thing } from '@renderer/ui/blocks';",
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

  describe('a barrel split into its homes', () => {
    const UI = 'src/renderer/ui';
    const VIEW = `${FILES}/View.tsx`;
    const edit = (rel: string, from: string, to: string) => {
      put(rel, readFileSync(join(tree, rel), 'utf8').replace(from, to));
      commit('tamper');
      return node(ASSERT, 'base..HEAD');
    };
    beforeEach(() => {
      put(`${UI}/primitives/index.ts`, "export { Button, Input } from './button';\n");
      put(`${UI}/primitives/button.tsx`, 'export const Button = 1;\nexport const Input = 2;\n');
      put(`${UI}/blocks/index.ts`, "export { Banner } from './Banner';\n");
      put(`${UI}/blocks/Banner.tsx`, 'export const Banner = 3;\n');
      put(
        `${UI}/index.ts`,
        "export { Button, Input } from '@renderer/ui/primitives';\nexport { Banner } from '@renderer/ui/blocks';\n",
      );
      put(
        VIEW,
        "import { Banner, Button, type Input } from '@renderer/ui';\nexport const v = [Banner, Button] as Input[];\n",
      );
      // One home only: the specifier alone changes.
      put(`${FILES}/One.tsx`, "import { Input } from '@renderer/ui';\nexport const one = Input;\n");
      commit('ui');
      git('tag', '-f', 'base');
      put(
        'scripts/refactor/maps/split.json',
        JSON.stringify({ moves: {}, splitBarrels: [`${UI}/index.ts`] }),
      );
      const r = node(MOVE, 'scripts/refactor/maps/split.json');
      if (r.status !== 0) throw new Error(r.stderr);
      commit('split');
    });

    it('passes a split import whose names are unchanged, and the barrel deleted', () => {
      expect(readFileSync(join(tree, VIEW), 'utf8')).toBe(
        "import { Banner } from '@renderer/ui/blocks';\nimport { Button, type Input } from '@renderer/ui/primitives';\nexport const v = [Banner, Button] as Input[];\n",
      );
      expect(readFileSync(join(tree, `${FILES}/One.tsx`), 'utf8')).toContain(
        "import { Input } from '@renderer/ui/primitives';",
      );
      const r = node(ASSERT, 'base..HEAD');
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    });

    it('fails a one-home import sent to another module', () => {
      const r = edit(`${FILES}/One.tsx`, '@renderer/ui/primitives', '@renderer/ui/blocks');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${FILES}/One.tsx:1: not an import change: Input names`);
    });

    it('fails a split that drops a name', () => {
      const r = edit(VIEW, 'Button, type Input', 'type Input');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${VIEW}:1: not an import change`);
    });

    it('fails a split that renames a name', () => {
      const r = edit(VIEW, 'Button, type Input', 'Input as Button, type Input');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${VIEW}:1: not an import change: Button names`);
    });

    it('fails a split that drops a type modifier', () => {
      const r = edit(VIEW, 'type Input', 'Input');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${VIEW}:1: not an import change: Input names`);
    });

    it('fails a file that still names the deleted barrel', () => {
      put(`${FILES}/late.ts`, "export const late = () => import('@renderer/ui');\n");
      commit('late');
      const r = node(ASSERT, 'base..HEAD');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${FILES}/late.ts:1: '@renderer/ui' names a deleted barrel`);
    });
  });

  it('fails a deleted file that is not a barrel', () => {
    git('rm', '-q', 'src/renderer/lib/a.ts');
    commit('rm');
    expect(node(ASSERT, 'base').stderr).toContain('src/renderer/lib/a.ts: deleted, not moved');
  });

  it('fails an added file that is not a barrel', () => {
    put('src/renderer/lib/d.ts', 'export const d = 4;\n');
    commit('add');
    expect(node(ASSERT, 'base').stderr).toContain('src/renderer/lib/d.ts: added');
  });
});
