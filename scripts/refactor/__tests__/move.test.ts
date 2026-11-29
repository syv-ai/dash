import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MOVE = resolve(__dirname, '../move.mjs');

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
const read = (rel: string) => readFileSync(join(tree, rel), 'utf8');

function move(map: object, ...flags: string[]) {
  writeFileSync(join(tree, 'map.json'), JSON.stringify(map));
  const r = spawnSync(process.execPath, [MOVE, 'map.json', ...flags], {
    cwd: tree,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
}

const FILES = 'src/renderer/features/files';

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), 'dash-move-'));
  git('init', '-q');
  put('src/renderer/lib/a.ts', 'export const a = 1;\nexport type A = number;\n');
  put('src/renderer/lib/b.ts', "import { a } from './a';\nexport const b = a;\n");
  put(
    'src/renderer/lib/__tests__/a.test.ts',
    "import { a } from '../a';\nvi.mock('../a');\nvoid a;\n",
  );
  put(
    'src/renderer/lib/__tests__/b.test.ts',
    "vi.mock('../a');\nimport { b } from '../b';\nvoid b;\n",
  );
  put('src/renderer/lib/c.ts', 'export const c = 3;\n');
  put('src/renderer/lib/c.test.ts', "import { c } from './c';\nvoid c;\n");
  put(
    'src/renderer/components/diffEditor/View.tsx',
    "import { a, type A } from '../../lib/a';\nexport const v: A = a;\n",
  );
  git('add', '-A');
  git('commit', '-qm', 'base');
});

afterEach(() => rmSync(tree, { recursive: true, force: true }));

describe('move.mjs', () => {
  it('rewrites a relative importer across modules to the barrel alias', () => {
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] });
    // lib may not import a feature: the import keeps naming the file.
    expect(read('src/renderer/lib/b.ts')).toContain("from '@renderer/features/files/a'");
    expect(read('src/renderer/components/diffEditor/View.tsx')).toContain(
      "import { a, type A } from '@renderer/features/files';",
    );
    expect(read(`${FILES}/index.ts`)).toBe(
      "export { a } from './a';\nexport type { A } from './a';\n",
    );
  });

  it('sends a feature’s views through views.ts, the rest through index.ts', () => {
    put('src/renderer/lib/Panel.tsx', 'export const Panel = () => null;\n');
    put(
      'src/renderer/components/diffEditor/Shell.tsx',
      "import { Panel } from '../../lib/Panel';\nimport { a } from '../../lib/a';\nexport const s = [Panel, a];\n",
    );
    git('add', '-A');
    git('commit', '-qm', 'views');
    move({
      moves: {
        'src/renderer/lib/a.ts': `${FILES}/a.ts`,
        'src/renderer/lib/Panel.tsx': `${FILES}/Panel.tsx`,
      },
      barrels: [FILES],
    });
    expect(read('src/renderer/components/diffEditor/Shell.tsx')).toContain(
      "import { Panel } from '@renderer/features/files/views';",
    );
    expect(read('src/renderer/components/diffEditor/Shell.tsx')).toContain(
      "import { a } from '@renderer/features/files';",
    );
    expect(read(`${FILES}/views.ts`)).toBe("export { Panel } from './Panel';\n");
    expect(read(`${FILES}/index.ts`)).not.toContain('Panel');
  });

  it('leaves an import the layer table forbids naming its file', () => {
    put(
      'src/renderer/state/ui/uiStore.ts',
      "import { a } from '../../lib/a';\nexport const u = a;\n",
    );
    git('add', '-A');
    git('commit', '-qm', 'store');
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] });
    expect(read('src/renderer/state/ui/uiStore.ts')).toContain(
      "import { a } from '@renderer/features/files/a';",
    );
  });

  it('rewrites a vi.mock string to the moved file, not the barrel', () => {
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] });
    expect(read('src/renderer/lib/__tests__/b.test.ts')).toContain(
      "vi.mock('@renderer/features/files/a');",
    );
  });

  it('writes a cross-module import as an alias to the file without a barrel', () => {
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` } });
    expect(read('src/renderer/lib/b.ts')).toContain("from '@renderer/features/files/a'");
  });

  it('keeps an import inside one module relative', () => {
    move({
      moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts`, 'src/renderer/lib/b.ts': `${FILES}/b.ts` },
    });
    expect(read(`${FILES}/b.ts`)).toBe("import { a } from './a';\nexport const b = a;\n");
  });

  it('moves a file’s tests into the new module’s __tests__', () => {
    move({
      moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts`, 'src/renderer/lib/c.ts': `${FILES}/c.ts` },
    });
    expect(read(`${FILES}/__tests__/a.test.ts`)).toContain("vi.mock('../a');");
    expect(read(`${FILES}/__tests__/c.test.ts`)).toContain("from '../c'");
    expect(existsSync(join(tree, 'src/renderer/lib/c.test.ts'))).toBe(false);
  });

  it('refuses a file whose path a string names, and says why', () => {
    put('src/main/window.ts', 'export const w = 1;\n');
    git('add', '-A');
    git('commit', '-qm', 'window');
    expect(() => move({ moves: { 'src/main/window.ts': 'src/main/app/window.ts' } })).toThrow(
      /src\/main\/window\.ts must not move: it loads preload\.js/,
    );
  });

  it('refuses a file that reads its own location', () => {
    put('src/main/paths.ts', "export const here = require('path').join(__dirname, 'x');\n");
    put('package.json', JSON.stringify({ main: 'dist/main/main/start.js' }));
    put('src/main/start.ts', 'export {};\n');
    git('add', '-A');
    git('commit', '-qm', 'paths');
    expect(() => move({ moves: { 'src/main/paths.ts': 'src/main/utils/paths.ts' } })).toThrow(
      /computes paths from its own location/,
    );
    expect(() => move({ moves: { 'src/main/start.ts': 'src/main/app/start.ts' } })).toThrow(
      /package\.json "main" names dist\/main\/main\/start\.js/,
    );
  });

  it('adds to an existing barrel only the names it does not export yet', () => {
    put(`${FILES}/z.ts`, 'export const z = 0;\n');
    put(`${FILES}/index.ts`, "// The files feature.\nexport { z } from './z';\n");
    put(
      'src/renderer/components/diffEditor/Z.tsx',
      "import { z } from '../../features/files/z';\nexport const zz = z;\n",
    );
    git('add', '-A');
    git('commit', '-qm', 'barrel');
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] });
    expect(read(`${FILES}/index.ts`)).toBe(
      "// The files feature.\nexport { z } from './z';\nexport { a } from './a';\nexport type { A } from './a';\n",
    );
  });

  it('leaves an import of a feature’s browser.ts on it', () => {
    put(`${FILES}/browser.ts`, 'export const host = 1;\n');
    put(
      'src/renderer/app/Shell.tsx',
      "import { host } from '@renderer/features/files/browser';\nexport const s = host;\n",
    );
    git('add', '-A');
    git('commit', '-qm', 'browser');
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] });
    expect(read('src/renderer/app/Shell.tsx')).toContain("from '@renderer/features/files/browser'");
  });

  it('drops a barrel’s placeholder export when it gains a line', () => {
    put(`${FILES}/index.ts`, '// The files feature.\nexport {};\n');
    git('add', '-A');
    git('commit', '-qm', 'placeholder');
    move({ moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] });
    expect(read(`${FILES}/index.ts`)).toBe(
      "// The files feature.\nexport { a } from './a';\nexport type { A } from './a';\n",
    );
  });

  it('merges two imports that now come through one barrel', () => {
    put('src/renderer/lib/d.ts', 'export const d = 4;\n');
    put(
      'src/renderer/components/diffEditor/Two.tsx',
      "import { a } from '../../lib/a';\nimport type { A } from '../../lib/a';\nimport { d } from '../../lib/d';\nexport const t: A = a + d;\n",
    );
    git('add', '-A');
    git('commit', '-qm', 'two');
    move({
      moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts`, 'src/renderer/lib/d.ts': `${FILES}/d.ts` },
      barrels: [FILES],
    });
    expect(read('src/renderer/components/diffEditor/Two.tsx')).toBe(
      "import { a, d } from '@renderer/features/files';\nimport type { A } from '@renderer/features/files';\nexport const t: A = a + d;\n",
    );
  });

  it('refuses a named import from an old Radix package under radix', () => {
    put(
      'src/renderer/ui/B.tsx',
      "import { Slot } from '@radix-ui/react-slot';\nexport const B = Slot;\n",
    );
    git('add', '-A');
    git('commit', '-qm', 'slot');
    expect(() =>
      move({ moves: { 'src/renderer/ui/B.tsx': 'src/renderer/ui/primitives/b.tsx' }, radix: true }),
    ).toThrow(/is not a namespace import/);
  });

  describe('splitBarrels', () => {
    const UI = 'src/renderer/ui';
    beforeEach(() => {
      put(`${UI}/primitives/index.ts`, "export { Button, type Size } from './button';\n");
      put(`${UI}/primitives/button.tsx`, 'export const Button = 1;\nexport type Size = 2;\n');
      put(`${UI}/blocks/index.ts`, "export { Banner } from './Banner';\n");
      put(`${UI}/blocks/Banner.tsx`, 'export const Banner = 3;\n');
      put(
        `${UI}/index.ts`,
        [
          "export { Button } from '@renderer/ui/primitives';",
          "export type { Size } from '@renderer/ui/primitives';",
          "export { Banner } from '@renderer/ui/blocks';",
          "export { a as lifted } from '@renderer/lib/a';",
          '',
        ].join('\n'),
      );
      put(
        `${FILES}/View.tsx`,
        [
          "import { Banner, type Size, lifted, Button as B } from '@renderer/ui';",
          "import type { Button } from '@renderer/ui';",
          'export const v: Size = [Banner, lifted, B] as never as Button;',
          '',
        ].join('\n'),
      );
      git('add', '-A');
      git('commit', '-qm', 'barrel');
    });

    it('splits each import into one per home, keeping type modifiers and name order', () => {
      move({ moves: {}, barrels: ['src/renderer/lib'], splitBarrels: [`${UI}/index.ts`] });
      expect(read(`${FILES}/View.tsx`)).toBe(
        [
          "import { Banner } from '@renderer/ui/blocks';",
          "import { type Size, Button as B } from '@renderer/ui/primitives';",
          // A name the barrel lifted from a file goes through that file's barrel, under its own name.
          "import { a as lifted } from '@renderer/lib';",
          "import type { Button } from '@renderer/ui/primitives';",
          'export const v: Size = [Banner, lifted, B] as never as Button;',
          '',
        ].join('\n'),
      );
      expect(existsSync(join(tree, `${UI}/index.ts`))).toBe(false);
      expect(read('src/renderer/lib/index.ts')).toBe("export { a } from './a';\n");
      // lib's own import of a.ts stays as written: neither end moved.
      expect(read('src/renderer/lib/b.ts')).toContain("from './a'");
    });

    it('refuses a barrel that something names other than by a named import', () => {
      put(`${FILES}/__tests__/view.test.ts`, "vi.mock('@renderer/ui');\n");
      git('add', '-A');
      git('commit', '-qm', 'mock');
      expect(() => move({ moves: {}, splitBarrels: [`${UI}/index.ts`] })).toThrow(
        `${FILES}/__tests__/view.test.ts:1`,
      );
      expect(existsSync(join(tree, `${UI}/index.ts`))).toBe(true);
      expect(read(`${FILES}/View.tsx`)).toContain("from '@renderer/ui';");
    });
  });

  it('changes nothing with --dry', () => {
    const out = move(
      { moves: { 'src/renderer/lib/a.ts': `${FILES}/a.ts` }, barrels: [FILES] },
      '--dry',
    );
    expect(out).toContain(`src/renderer/lib/a.ts → ${FILES}/a.ts`);
    expect(git('status', '--porcelain')).toBe('?? map.json\n');
  });
});
