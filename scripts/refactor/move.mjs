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
// - Named imports of one specifier in a rewritten file merge into one.
// - A barrel that exists keeps its lines; only the names it does not export yet
//   are added (and a placeholder `export {};` goes).
// - `"radix": true` rewrites `import * as X from '@radix-ui/react-y'` to
//   `import { Y as X } from 'radix-ui'` (UI plan U-D6); a named import from an
//   old package is refused, as radix-ui exports each package as a namespace.
// - `"shim": "<index.ts>"`: a re-export the shim's layer may no longer make
//   (its file moved up, into a feature or the app) leaves the shim, and each
//   import of that name through the shim is split off into an import of its
//   new home, routed through `barrels` as above.
// - `"splitBarrels": ["<index.ts>"]`: each barrel goes (UI plan U3). Every
//   named import through it becomes one import per home its names come from
//   (the module the barrel re-exported each from, routed through `barrels`),
//   keeping `type` modifiers and name order; any other reference to it is
//   refused. "moves" may be empty.
//
// Only specifier text changes, which assert-mechanical.mjs then proves.
// Dev-time only; deleted with scripts/refactor/ in P11.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
import ts from 'typescript';
import {
  ALIASES,
  findSpecifiers,
  isLocal,
  mergeImports,
  parse,
  radixName,
  resolveSpecifier,
  splitImport,
} from './specifiers.mjs';

const require = createRequire(import.meta.url);
const { allowed, classify } = require('../guard/layers.cjs');

const CODE = /\.[cm]?[jt]sx?$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const isFile = (rel) => existsSync(rel) && statSync(rel).isFile();
const lineOf = (text, pos) => text.slice(0, pos).split('\n').length;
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
const isSurface = (rel, barrel) =>
  [`${barrel}/index.ts`, `${barrel}/views.ts`, `${barrel}/browser.ts`].includes(rel);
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
  const need = (via, target, names) => {
    if (!exportsOf.has(via)) exportsOf.set(via, new Map());
    const byFile = exportsOf.get(via);
    const entry = byFile.get(target) ?? new Map();
    for (const { name, type } of names) entry.set(name, (entry.get(name) ?? true) && type);
    byFile.set(target, entry);
  };
  /** The barrel surface `from` should import `target` through, or null (both at new paths). */
  const routeOf = (from, target) => {
    const barrel = barrels.find(
      (b) =>
        inside(target, b) &&
        !isSurface(target, b) &&
        !inside(from, b) &&
        classify(from) !== classify(target) &&
        // An import the table forbids keeps naming its file: through
        // the barrel it would load the whole module, closing cycles.
        allowed(from, surfaceOf(b, target), { typeOnly: true }).ok,
    );
    return barrel ? surfaceOf(barrel, target) : null;
  };
  const addEdit = (next, edit) => {
    const list = edits.get(next) ?? [];
    list.push(edit);
    edits.set(next, list);
  };
  for (const file of tracked.filter((f) => f.startsWith('src/') && CODE.test(f))) {
    const text = readFileSync(file, 'utf8');
    const next = moved(file);
    for (const s of findSpecifiers(file, text)) {
      if (map.radix && s.kind === 'static' && radixName(s.value)) {
        const clause = s.decl.importClause;
        const ns =
          clause &&
          !clause.name &&
          clause.namedBindings &&
          ts.isNamespaceImport(clause.namedBindings)
            ? clause.namedBindings.name.text
            : null;
        if (!ns) fail(`${file}: '${s.value}' is not a namespace import; rewrite it by hand`);
        const name = radixName(s.value);
        const value = `import { ${name === ns ? name : `${name} as ${ns}`} } from 'radix-ui';`;
        addEdit(next, {
          start: s.decl.getStart(),
          end: s.decl.getEnd(),
          from: s.value,
          value,
          source: file,
        });
        continue;
      }
      if (!isLocal(s.value)) continue;
      const target = resolveSpecifier(file, s.value, existsOld);
      if (!target) continue;
      const nextTarget = moved(target);
      // Neither end moved: the import stays as written, barrels or not.
      if (next === file && nextTarget === target) continue;
      const names = s.kind === 'static' ? namedImports(s.decl) : null;
      const via = names ? routeOf(next, nextTarget) : null;
      if (via) need(via, nextTarget, names);
      const value = format(next, nextTarget, s.value, via);
      if (value === s.value) continue;
      addEdit(next, { start: s.start, end: s.end, from: s.value, value, source: file });
    }
  }

  /** The names a barrel already exports, so a line is added for the rest only. */
  const exportedBy = (surface) => {
    if (!existsSync(surface)) return new Set();
    return new Set(
      parse(surface, readFileSync(surface, 'utf8'))
        .statements.filter((s) => ts.isExportDeclaration(s) && s.exportClause)
        .flatMap((s) => (ts.isNamedExports(s.exportClause) ? s.exportClause.elements : []))
        .map((e) => e.name.text),
    );
  };
  const barrelText = (surface) => {
    const lines = [];
    const has = exportedBy(surface);
    for (const [file, names] of [...exportsOf.get(surface)].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const spec = format(surface, file, '', null);
      const fresh = [...names].filter(([n]) => !has.has(n));
      const values = fresh
        .filter(([, t]) => !t)
        .map(([n]) => n)
        .sort();
      const types = fresh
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
  if (dry) {
    for (const surface of [...exportsOf.keys()].sort()) {
      console.log(`Barrel ${surface}:`);
      for (const line of barrelText(surface)) console.log(`  ${line}`);
    }
    return;
  }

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
  const files = tracked.map(moved);
  const split = [
    ...(map.shim
      ? splitBarrel(posix.normalize(map.shim), files, routeOf, need, { remove: false })
      : []),
    ...(map.splitBarrels ?? []).flatMap((b) =>
      splitBarrel(posix.normalize(b), files, routeOf, need, { remove: true }),
    ),
  ];
  // Two files of one layer now come through one barrel: one import each.
  for (const file of new Set([...edits.keys(), ...split])) {
    const merged = mergeImports(file, readFileSync(file, 'utf8'));
    if (merged !== null) writeFileSync(file, merged);
  }
  for (const index of [...exportsOf.keys()].sort()) {
    const lines = barrelText(index);
    if (!lines.length) continue;
    const existing = existsSync(index)
      ? readFileSync(index, 'utf8').replace(/^export \{\};\n/m, '')
      : '';
    writeFileSync(index, `${existing}${lines.join('\n')}\n`);
    git('add', index);
  }
  git('add', ...new Set([...moves.values(), ...edits.keys(), ...split]));
}

/**
 * Pass 3, on the moved tree: names leave a barrel, and every import of one
 * through the barrel becomes an import of its new home (splitImport), routed
 * through `barrels`. A shim loses the re-exports its layer may no longer make
 * (their file moved up, into a feature or the app); a split barrel loses them
 * all and is deleted, so any other reference to it (a default or namespace
 * import, `export … from`, import(), a mock) is refused before anything is
 * written. Returns the files it wrote.
 */
function splitBarrel(barrel, files, routeOf, need, { remove }) {
  const barrelText = readFileSync(barrel, 'utf8');
  const leaving = new Map(); // name the barrel exported → { target, imported }
  const cuts = [];
  for (const d of parse(barrel, barrelText).statements) {
    if (!ts.isExportDeclaration(d) || !d.moduleSpecifier || !d.exportClause) continue;
    const target = resolveSpecifier(barrel, d.moduleSpecifier.text, isFile);
    if (!target || (!remove && allowed(barrel, target, { typeOnly: d.isTypeOnly }).ok)) continue;
    for (const e of d.exportClause.elements) {
      leaving.set(e.name.text, { target, imported: (e.propertyName ?? e.name).text });
    }
    cuts.push([d.getFullStart(), d.getEnd()]);
  }
  if (!leaving.size) return [];

  const rewrites = new Map(); // file → its split text
  const refused = [];
  for (const file of files.filter((f) => f.startsWith('src/') && CODE.test(f) && isFile(f))) {
    if (file === barrel) continue;
    const text = readFileSync(file, 'utf8');
    const replacements = [];
    for (const s of findSpecifiers(file, text)) {
      if (resolveSpecifier(file, s.value, isFile) !== barrel) continue;
      const clause = s.decl && ts.isImportDeclaration(s.decl) ? s.decl.importClause : null;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings);
      if (clause?.name && named && !remove) {
        fail(`${file}: a default import beside the shim's names; split it by hand`);
      }
      if (!named || clause.name) {
        if (remove) refused.push(`${file}:${lineOf(text, s.start)}`);
        continue;
      }
      const value = splitImport(s.decl, (name, type) => {
        const home = leaving.get(name);
        if (!home) return null;
        const via = routeOf(file, home.target);
        if (via) need(via, home.target, [{ name: home.imported, type }]);
        return { spec: format(file, home.target, '', via), name: home.imported };
      });
      if (value !== null) replacements.push([s.decl.getStart(), s.decl.getEnd(), value]);
    }
    if (!replacements.length) continue;
    let out = text;
    for (const [a, b, value] of replacements.reverse())
      out = out.slice(0, a) + value + out.slice(b);
    rewrites.set(file, out);
  }
  if (refused.length) {
    fail(
      `${barrel} goes, but these name it other than by a named import; rewrite them by hand:\n  ${refused.join('\n  ')}`,
    );
  }

  console.log(`Leaving ${barrel}: ${[...leaving.keys()].join(', ')}`);
  if (remove) git('rm', '-q', barrel);
  else {
    let next = barrelText;
    for (const [a, b] of cuts.reverse()) next = next.slice(0, a) + next.slice(b);
    writeFileSync(barrel, next);
  }
  for (const [file, text] of rewrites) {
    writeFileSync(file, text);
    console.log(`  split ${file}`);
  }
  return [...(remove ? [] : [barrel]), ...rewrites.keys()];
}

main();
