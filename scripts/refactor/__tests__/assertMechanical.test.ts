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

  it('fails an added file that is not a barrel', () => {
    put('src/renderer/lib/d.ts', 'export const d = 4;\n');
    commit('add');
    expect(node(ASSERT, 'base').stderr).toContain('src/renderer/lib/d.ts: added');
  });
});
