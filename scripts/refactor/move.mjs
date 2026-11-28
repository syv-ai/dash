// The move codemod (D12): moves files and rewrites every reference to them.
//
//   node scripts/refactor/move.mjs <map.json> [--dry]
//
// map.json: { "moves": { "<from>": "<to>" }, "barrels": ["<module dir>"] },
// repo-relative paths, run from the repo root.
//
// - Each file moves with `git mv`; its tests come along: <dir>/<name>.test.ts
//   and <dir>/__tests__/<name>[.*].test.ts land in the new dir's __tests__/.
// - Every specifier that names a moved file, or sits in a moved file, is
//   rewritten: static imports, `export … from`, import(), require(), import
//   types and the vi.mock family. A reference inside one layer
//   (scripts/guard/layers.cjs) is relative; across layers it takes the alias
//   (@main/, @renderer/, @shared/).
// - For each barrel dir, an index.ts re-exports by name exactly what other
//   modules (other layers) import from the dir, and their named static imports go through it
//   (`@renderer/features/files`). Mocks, import() and require() keep naming the
//   file, so what a test mocks and when a module loads do not change.
//   A feature's barrel is two surfaces (D15): its views (.tsx) go through
//   views.ts (`@renderer/features/files/views`), everything else through the
//   Node-safe index.ts. An import the layer table forbids (a store reaching
//   up into a feature) keeps naming the file: it stays a visible violation
//   instead of loading the whole feature.
//
// Only specifier text changes, which assert-mechanical.mjs then proves.
// Dev-time only; deleted with scripts/refactor/ in P11.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
import ts from 'typescript';
import { ALIASES, findSpecifiers, isLocal, resolveSpecifier } from './specifiers.mjs';

const require = createRequire(import.meta.url);
const { allowed, classify } = require('../guard/layers.cjs');

const CODE = /\.[cm]?[jt]sx?$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const isFile = (rel) => existsSync(rel) && statSync(rel).isFile();
const fail = (message) => {
  console.error(`move: ${message}`);
  process.exit(1);
};

/** The moves, plus each moved file's tests. */
// Files whose path is named in a string that no import rewrite reaches (plan
// review focus 5). Moving one breaks the app at run time, not at type-check.
const PINNED = {
  'src/main/entry.ts': 'package.json "main" names dist/main/main/entry.js',
  'src/main/window.ts': 'it loads preload.js and ../../renderer/index.html from __dirname',
  'src/main/preload.ts': 'window.ts loads it as path.join(__dirname, "preload.js")',
  'src/main/lsp/serverRegistry.ts': 'it finds bundled language servers from __dirname',
  'src/renderer/index.html': 'window.ts loads it by path, and Vite uses it as the entry',
  'src/renderer/main.tsx': 'index.html loads it as <script src="./main.tsx">',
};

/** Why a file may not move, or null. Also catches a file the list misses that reads its own location. */
function pinnedBecause(rel) {
  if (PINNED[rel]) return PINNED[rel];
  const pkgMain = existsSync('package.json')
    ? (JSON.parse(readFileSync('package.json', 'utf8')).main ?? '')
    : '';
  const fromMain = pkgMain.replace(/^dist\/main\//, 'src/').replace(/\.js$/, '.ts');
  if (pkgMain && rel === fromMain) return `package.json "main" names ${pkgMain}`;
  if (CODE.test(rel) && /__dirname|import\.meta\.(url|dirname)/.test(readFileSync(rel, 'utf8'))) {
    return 'it computes paths from its own location (__dirname or import.meta); add it to PINNED or move it by hand';
  }
  return null;
}

function planMoves(map) {
  const moves = new Map(
    Object.entries(map.moves ?? {}).map(([a, b]) => [posix.normalize(a), posix.normalize(b)]),
  );
  for (const [from, to] of moves) {
    if (!isFile(from)) fail(`${from} does not exist`);
    if (existsSync(to)) fail(`${to} already exists`);
    const why = pinnedBecause(from);
    if (why) fail(`${from} must not move: ${why}`);
  }
  const tracked = git('ls-files').split('\n').filter(Boolean);
  for (const [from, to] of [...moves]) {
    if (/(^|\/)__tests__\/|\.test\./.test(from)) continue;
    const dir = posix.dirname(from);
    const name = posix.basename(from).replace(CODE, '');
    const testName = new RegExp(
      `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\..+)?\\.test\\.[cm]?[jt]sx?$`,
    );
    for (const file of tracked) {
      const inTests = posix.dirname(file) === `${dir}/__tests__`;
      const colocated = posix.dirname(file) === dir;
      if ((inTests || colocated) && testName.test(posix.basename(file)) && !moves.has(file)) {
        moves.set(file, `${posix.dirname(to)}/__tests__/${posix.basename(file)}`);
      }
    }
  }
  return { moves, tracked };
}

/** `src/renderer/x/index.ts` → `@renderer/x`; null outside the aliased trees. */
function aliasOf(rel) {
  const entry = Object.entries(ALIASES).find(([, dir]) => rel.startsWith(dir));
  if (!entry) return null;
  return entry[0] + stripModule(rel.slice(entry[1].length));
}

/** Drops the extension and a trailing /index, as an import names a module. */
const stripModule = (rel) =>
  rel.replace(/\.d\.ts$|\.[cm]?[jt]sx?$/, '').replace(/(^|\/)index$/, '');

/** A specifier from `fromRel` to `toRel` (both at their new paths). */
function format(fromRel, toRel, original, barrel) {
  if (barrel) return aliasOf(barrel);
  const keepExt = /\.[cm]?[jt]sx?$/.test(original);
  const sameLayer = classify(fromRel) !== null && classify(fromRel) === classify(toRel);
  const alias = aliasOf(toRel);
  if (!sameLayer && alias && !keepExt) return alias;
  let rel = posix.relative(posix.dirname(fromRel), toRel);
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return keepExt ? rel : stripModule(rel);
}

const inside = (rel, dir) => rel.startsWith(`${dir}/`);

/** A feature's views go through views.ts, the rest through index.ts (D15). */
const splits = (barrel) => barrel.startsWith('src/renderer/features/');
const isSurface = (rel, barrel) => rel === `${barrel}/index.ts` || rel === `${barrel}/views.ts`;
const surfaceOf = (barrel, target) =>
  splits(barrel) && /\.tsx$/.test(target) ? `${barrel}/views.ts` : `${barrel}/index.ts`;

/** Named imports a static declaration takes, or null when it can't go through a barrel. */
function namedImports(decl) {
  if (ts.isExportDeclaration(decl)) {
    if (!decl.exportClause || !ts.isNamedExports(decl.exportClause)) return null;
    return decl.exportClause.elements.map((e) => ({
      name: (e.propertyName ?? e.name).text,
      type: decl.isTypeOnly || e.isTypeOnly,
    }));
  }
  const clause = decl.importClause;
  if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings))
    return null;
  return clause.namedBindings.elements.map((e) => ({
    name: (e.propertyName ?? e.name).text,
    type: clause.isTypeOnly || e.isTypeOnly,
  }));
}

function main() {
  const [mapFile, ...flags] = process.argv.slice(2);
  if (!mapFile) fail('usage: node scripts/refactor/move.mjs <map.json> [--dry]');
  const dry = flags.includes('--dry');
  const map = JSON.parse(readFileSync(mapFile, 'utf8'));
  const barrels = (map.barrels ?? []).map((d) => posix.normalize(d).replace(/\/$/, ''));
  const { moves, tracked } = planMoves(map);
  const moved = (rel) => moves.get(rel) ?? rel;
  const trackedSet = new Set(tracked);
  const existsOld = (rel) => trackedSet.has(rel) || isFile(rel);

  // Pass 1: every specifier that changes, and what each barrel must export.
  const edits = new Map(); // new path → [{ start, end, value }]
  const exportsOf = new Map(); // surface file → Map(file → Map(name → type))
  for (const file of tracked.filter((f) => f.startsWith('src/') && CODE.test(f))) {
    const text = readFileSync(file, 'utf8');
    const next = moved(file);
    for (const s of findSpecifiers(file, text)) {
      if (!isLocal(s.value)) continue;
      const target = resolveSpecifier(file, s.value, existsOld);
      if (!target) continue;
      const nextTarget = moved(target);
      const barrel =
        s.kind === 'static'
          ? barrels.find(
              (b) =>
                inside(nextTarget, b) &&
                !isSurface(nextTarget, b) &&
                !inside(next, b) &&
                classify(next) !== classify(nextTarget) &&
                // An import the table forbids keeps naming its file: through
                // the barrel it would load the whole module, closing cycles.
                allowed(next, surfaceOf(b, nextTarget), { typeOnly: true }).ok,
            )
          : undefined;
      const names = barrel ? namedImports(s.decl) : null;
      const via = barrel && names ? surfaceOf(barrel, nextTarget) : null;
      if (next === file && nextTarget === target && !via) continue;
      if (via) {
        if (!exportsOf.has(via)) exportsOf.set(via, new Map());
        const byFile = exportsOf.get(via);
        const entry = byFile.get(nextTarget) ?? new Map();
        for (const { name, type } of names) entry.set(name, (entry.get(name) ?? true) && type);
        byFile.set(nextTarget, entry);
      }
      const value = format(next, nextTarget, s.value, via);
      if (value === s.value) continue;
      const list = edits.get(next) ?? [];
      list.push({ start: s.start, end: s.end, from: s.value, value, source: file });
      edits.set(next, list);
    }
  }

  const surfaces = [...exportsOf.keys()].sort();
  const barrelText = (surface) => {
    const lines = [];
    for (const [file, names] of [...exportsOf.get(surface)].sort(([a], [b]) => a.localeCompare(b))) {
      const spec = format(surface, file, '', null);
      const values = [...names]
        .filter(([, t]) => !t)
        .map(([n]) => n)
        .sort();
      const types = [...names]
        .filter(([, t]) => t)
        .map(([n]) => n)
        .sort();
      if (values.length) lines.push(`export { ${values.join(', ')} } from '${spec}';`);
      if (types.length) lines.push(`export type { ${types.join(', ')} } from '${spec}';`);
    }
    return lines;
  };

  console.log(`${dry ? 'Would move' : 'Moving'} ${moves.size} file(s):`);
  for (const [from, to] of moves) console.log(`  ${from} → ${to}`);
  console.log(`${dry ? 'Would rewrite' : 'Rewriting'} specifiers in ${edits.size} file(s):`);
  for (const [file, list] of edits) {
    console.log(`  ${file}`);
    for (const e of list) console.log(`    '${e.from}' → '${e.value}'`);
  }
  for (const surface of surfaces) {
    console.log(`Barrel ${surface}:`);
    for (const line of barrelText(surface)) console.log(`  ${line}`);
  }
  if (dry) return;

  // Pass 2: apply. Texts are read before any file moves.
  const texts = new Map(
    [...edits].map(([next, list]) => [next, readFileSync(list[0].source, 'utf8')]),
  );
  for (const [from, to] of moves) {
    mkdirSync(posix.dirname(to), { recursive: true });
    git('mv', from, to);
  }
  for (const [next, list] of edits) {
    let text = texts.get(next);
    for (const e of [...list].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, e.start) + e.value + text.slice(e.end);
    }
    writeFileSync(next, text);
  }
  for (const index of surfaces) {
    const lines = barrelText(index);
    if (!lines.length) continue;
    const existing = existsSync(index) ? readFileSync(index, 'utf8') : '';
    const fresh = lines.filter((line) => !existing.includes(line));
    writeFileSync(index, `${existing}${fresh.join('\n')}\n`);
    git('add', index);
  }
  git('add', ...new Set([...moves.values(), ...edits.keys()]));
}

main();
