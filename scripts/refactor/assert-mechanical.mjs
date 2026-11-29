// Proves a commit range is a mechanical move (D12): what move.mjs does and
// nothing else, so a reviewer can trust a large diff.
//
//   node scripts/refactor/assert-mechanical.mjs <base>..<head>   (or <base>, meaning <base>..HEAD)
//
// Passes when every changed code file, renamed or not, has the same tokens on
// both sides once module specifiers are masked (so a rewritten import, or one
// that prettier re-wrapped, passes; any other change fails), every specifier
// still names the module it named at <base> (at its new path, or through a
// barrel that re-exports it; imports and the vi.mock family alike). Where the
// import declarations themselves changed (split off a shim, re-routed, an old
// `@radix-ui/react-*` namespace now `radix-ui`'s export), the rest of the file
// must have the same tokens and each binding name the same export of the same
// module, followed through barrels; a barrel may gain or lose names (and so
// load a module it did not, `export {} from` included), but no file there may
// hold an `export *`, whose names that check cannot follow. Every added file
// is an index.ts or views.ts (a feature's two surfaces, D15) of `export … from` lines,
// nothing was deleted outright but a barrel of re-exports that no specifier at
// <head> names any more (one split into the modules it re-exported, UI plan
// U3: its importers' bindings, checked as above, still name the same exports),
// and the only other files touched are move maps (scripts/refactor/maps/).
// It also checks that every vi.mock-family specifier in a test at <head>
// names a real file: a missed mock string fails no test, the real module just
// loads in its place.
//
//   node scripts/refactor/assert-mechanical.mjs --ipc <base>..<head>
//
// Proves an ipc sweep (ipc.mjs, 8.8) instead: every changed file is a code
// file under src/ whose tokens outside its imports are the same once each
// `window.electronAPI` at <base> reads `ipc()`, and whose imports are the same
// but for `ipc` added to (or a new import of) the platform index, and which
// declares no `ipc` of its own (that would shadow the import). The lowered
// ratchet (scripts/guard/baseline.json) may ride along.
// Dev-time only; deleted with scripts/refactor/ in P11.

import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import {
  PLATFORM_INDEX,
  bindsIpcElsewhere,
  findSpecifiers,
  isLocal,
  parse,
  platformImport,
  radixName,
  resolveSpecifier,
} from './specifiers.mjs';

const CODE = /\.[cm]?[jt]sx?$/;
const MAPS = /^scripts\/refactor\/maps\//;
const SURFACE = /(^|\/)(index|views|browser)\.ts$/;
const TEST = /(^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const shown = new Map();
const show = (rev, file) => {
  const at = `${rev}:${file}`;
  if (!shown.has(at)) shown.set(at, git('show', at));
  return shown.get(at);
};

/** Tokens without trivia; specifiers masked; a comma before a closing bracket dropped. */
function tokens(file, text) {
  const masked = new Set(findSpecifiers(file, text).map((s) => s.start - 1));
  const variant = /\.[cm]?[jt]sx$/.test(file)
    ? ts.LanguageVariant.JSX
    : ts.LanguageVariant.Standard;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, variant, text);
  const out = [];
  // A `}` that closes a template's `${…}` resumes the template, which the
  // scanner only knows when told; otherwise the rest of the file scans skewed.
  const open = [];
  const K = ts.SyntaxKind;
  for (let kind = scanner.scan(); kind !== K.EndOfFileToken; kind = scanner.scan()) {
    if (kind === K.TemplateHead || kind === K.OpenBraceToken) open.push(kind);
    else if (kind === K.CloseBraceToken && open.pop() === K.TemplateHead) {
      if (scanner.reScanTemplateToken(false) === K.TemplateMiddle) open.push(K.TemplateHead);
    }
    const start = scanner.getTokenStart();
    out.push({ text: masked.has(start) ? '<specifier>' : scanner.getTokenText(), start });
  }
  const closers = new Set([')', ']', '}']);
  return out.filter((t, i) => !(t.text === ',' && closers.has(out[i + 1]?.text)));
}

const lineOf = (text, pos) => text.slice(0, pos).split('\n').length;
const lineText = (text, line) => text.split('\n')[line - 1]?.trim() ?? '';

/** The first token difference between two versions, or null. */
function firstDifference(oldFile, oldText, newFile, newText) {
  const a = tokens(oldFile, oldText);
  const b = tokens(newFile, newText);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i <= n; i++) {
    if (i === n && a.length === b.length) return null;
    if (a[i]?.text !== b[i]?.text) {
      const line = b[i] ? lineOf(newText, b[i].start) : newText.split('\n').length;
      return { line, text: lineText(newText, line) };
    }
  }
  return null;
}

/** An index.ts that only re-exports (or is the empty placeholder `export {};`). */
function isBarrel(file, text) {
  const source = parse(file, text);
  return source.statements.every(
    (s) =>
      ts.isExportDeclaration(s) &&
      (s.moduleSpecifier ||
        (s.exportClause && ts.isNamedExports(s.exportClause) && !s.exportClause.elements.length)),
  );
}

/**
 * What `name` imported through `spec` in `from` is at `rev`: the module that
 * defines it and its name there, following barrels' `export { … } from`. A
 * package's name is the package; an old `@radix-ui/react-*` namespace is the
 * `radix-ui` export it became (U-D6).
 */
function originOf(rev, from, spec, name, exists) {
  if (!isLocal(spec)) {
    const radix = radixName(spec);
    return radix && name === '*' ? { mod: 'radix-ui', name: radix } : { mod: spec, name };
  }
  const target = resolveSpecifier(from, spec, exists);
  if (!target) return { mod: `?${spec}`, name };
  if (name !== '*' && SURFACE.test(target)) {
    for (const d of parse(target, show(rev, target)).statements) {
      if (!ts.isExportDeclaration(d) || !d.moduleSpecifier || !d.exportClause) continue;
      if (!ts.isNamedExports(d.exportClause)) continue;
      const e = d.exportClause.elements.find((x) => x.name.text === name);
      if (e)
        return originOf(
          rev,
          target,
          d.moduleSpecifier.text,
          (e.propertyName ?? e.name).text,
          exists,
        );
    }
  }
  return { mod: target, name, local: true };
}

/**
 * A file's static imports and re-exports as bindings, `key → what it names`,
 * plus the ranges their declarations span and the lines of its `export *`s.
 * `rename` maps a <base> path to its <head> path, so both sides read in
 * <head>'s coordinates.
 */
function bindingsOf(rev, file, text, exists, rename = (f) => f) {
  const source = parse(file, text);
  const bindings = new Map();
  const ranges = [];
  const stars = [];
  const add = (key, type, spec, name) => {
    const o = originOf(rev, file, spec, name, exists);
    const value = `${type ? 'type ' : ''}${o.local ? rename(o.mod) : o.mod}#${o.name}`;
    // A side-effect import can repeat: count it.
    const k = bindings.has(key) && key.startsWith('side:') ? `${key}+` : key;
    bindings.set(k, value);
  };
  for (const d of source.statements) {
    if (ts.isImportDeclaration(d)) {
      ranges.push([d.getStart(), d.getEnd()]);
      const spec = d.moduleSpecifier.text;
      const clause = d.importClause;
      if (!clause) {
        add(`side:${spec}`, false, spec, '*');
        continue;
      }
      if (clause.name) add(clause.name.text, clause.isTypeOnly, spec, 'default');
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named)) add(named.name.text, clause.isTypeOnly, spec, '*');
      if (named && ts.isNamedImports(named)) {
        for (const e of named.elements) {
          add(
            e.name.text,
            clause.isTypeOnly || e.isTypeOnly,
            spec,
            (e.propertyName ?? e.name).text,
          );
        }
      }
    } else if (
      ts.isExportDeclaration(d) &&
      !d.moduleSpecifier &&
      d.exportClause &&
      ts.isNamedExports(d.exportClause) &&
      !d.exportClause.elements.length
    ) {
      // A barrel's placeholder `export {};` exports nothing.
      ranges.push([d.getStart(), d.getEnd()]);
    } else if (ts.isExportDeclaration(d) && d.moduleSpecifier) {
      ranges.push([d.getStart(), d.getEnd()]);
      const spec = d.moduleSpecifier.text;
      if (!d.exportClause) stars.push(lineOf(text, d.getStart()));
      else if (ts.isNamedExports(d.exportClause)) {
        for (const e of d.exportClause.elements) {
          add(
            `export ${e.name.text}`,
            d.isTypeOnly || e.isTypeOnly,
            spec,
            (e.propertyName ?? e.name).text,
          );
        }
      }
    }
  }
  return { bindings, ranges, stars };
}

/**
 * Why two versions of a file differ beyond their imports, or null: the tokens
 * outside the import and re-export declarations must be the same, and every
 * binding must name what it named. Declarations may split, merge, reorder or
 * re-route through a barrel. In a barrel only the names on both sides are
 * compared: one may gain names or lose them (type-check holds the importers).
 * Gaining a name, or an `export {} from`, loads a module the barrel did not;
 * allowed, as a barrel's job. An `export *` on either side fails: its names
 * are not in the bindings, so a named export could shadow one, or the star
 * re-target beside a gained name, unseen. Split the change so that file's
 * tokens stay the same.
 */
function importLevelDifference(
  base,
  head,
  oldFile,
  oldText,
  newFile,
  newText,
  inBase,
  inHead,
  renamed,
) {
  const rename = (f) => renamed.get(f) ?? f;
  const before = bindingsOf(base, oldFile, oldText, inBase, rename);
  const after = bindingsOf(head, newFile, newText, inHead);
  if (after.stars.length || before.stars.length) {
    return {
      line: after.stars[0] ?? 1,
      text: 'an `export *`, whose names this check cannot follow',
    };
  }
  const outside = (ranges) => (t) => !ranges.some(([a, b]) => t.start >= a && t.start < b);
  const a = tokens(oldFile, oldText).filter(outside(before.ranges));
  const b = tokens(newFile, newText).filter(outside(after.ranges));
  const at = b.findIndex((t, i) => t.text !== a[i]?.text);
  if (at !== -1 || a.length !== b.length) {
    const line = at === -1 ? newText.split('\n').length : lineOf(newText, b[at].start);
    return { line, text: lineText(newText, line) };
  }
  const barrel = SURFACE.test(newFile) && isBarrel(newFile, newText);
  for (const [key, value] of after.bindings) {
    const was = before.bindings.get(key);
    if (was === undefined && barrel) continue;
    if (was !== value) {
      return { line: 1, text: `${key} names ${value}, but named ${was ?? 'nothing'}` };
    }
  }
  if (!barrel) {
    for (const key of before.bindings.keys()) {
      if (!after.bindings.has(key)) return { line: 1, text: `${key} is no longer imported` };
    }
  }
  return null;
}

function range(arg) {
  const three = arg.split('...');
  if (three.length === 2)
    return [git('merge-base', three[0], three[1] || 'HEAD').trim(), three[1] || 'HEAD'];
  const [base, head] = arg.split('..');
  return [base, head || 'HEAD'];
}

/** Paths at a revision, as a set. */
const treeAt = (rev) =>
  new Set(git('ls-tree', '-r', '--name-only', rev).split('\n').filter(Boolean));

/** The files an index.ts re-exports from, resolved at `rev`. */
function reexported(index, text, exists) {
  return findSpecifiers(index, text)
    .filter((s) => s.kind === 'static')
    .map((s) => resolveSpecifier(index, s.value, exists))
    .filter(Boolean);
}

function changesIn(base, head) {
  const raw = git('diff', '--name-status', '-M', '-z', base, head).split('\0').filter(Boolean);
  const changes = [];
  for (let i = 0; i < raw.length; ) {
    const status = raw[i++];
    const oldFile = raw[i++];
    const newFile = status.startsWith('R') || status.startsWith('C') ? raw[i++] : oldFile;
    changes.push({ status, oldFile, newFile });
  }
  return changes;
}

function report(base, head, problems, what) {
  if (problems.length) {
    console.error(`assert-mechanical: ${base}..${head} is not mechanical:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`assert-mechanical: ${base}..${head} is mechanical (${what}).`);
}

/** A file's import declarations, each as comparable text, plus the ranges they span. */
function importsOf(file, text, exists) {
  const source = parse(file, text);
  const decls = source.statements.filter(ts.isImportDeclaration);
  const list = decls.map((d) => {
    const clause = d.importClause;
    const named = clause?.namedBindings;
    return {
      spec: d.moduleSpecifier.text,
      platform:
        !clause?.isTypeOnly &&
        resolveSpecifier(file, d.moduleSpecifier.text, exists) === PLATFORM_INDEX,
      head: `${clause?.isTypeOnly ? 'type ' : ''}${clause?.name?.text ?? ''}${named && ts.isNamespaceImport(named) ? `* as ${named.name.text}` : ''}`,
      named:
        named && ts.isNamedImports(named)
          ? named.elements.map(
              (e) =>
                `${e.isTypeOnly ? 'type ' : ''}${e.propertyName ? `${e.propertyName.text} as ` : ''}${e.name.text}`,
            )
          : null,
    };
  });
  return { list, ranges: decls.map((d) => [d.getStart(), d.getEnd()]) };
}

const key = (decl) => JSON.stringify([decl.spec, decl.head, decl.named]);

/** The --ipc check: only `window.electronAPI` → `ipc()` and the `ipc` import changed. */
function assertIpc(base, head) {
  const problems = [];
  const changes = changesIn(base, head);
  const atBase = treeAt(base);
  const atHead = treeAt(head);
  for (const { status, oldFile, newFile } of changes) {
    if (newFile === 'scripts/guard/baseline.json') continue;
    if (status !== 'M' || !CODE.test(newFile) || !newFile.startsWith('src/')) {
      problems.push(`${newFile}: ${status}, not a code file under src/ changed in place`);
      continue;
    }
    const oldText = show(base, oldFile);
    const newText = show(head, newFile);
    const before = importsOf(oldFile, oldText, (rel) => atBase.has(rel));
    const after = importsOf(newFile, newText, (rel) => atHead.has(rel));

    const outside = (ranges) => (t) => !ranges.some(([a, b]) => t.start >= a && t.start < b);
    const exists = (rel) => atHead.has(rel);
    const source = parse(newFile, newText);
    if (bindsIpcElsewhere(source, platformImport(newFile, source, exists))) {
      problems.push(`${newFile}: declares its own \`ipc\`, which shadows the platform import`);
      continue;
    }
    const oldBody = tokens(oldFile, oldText).filter(outside(before.ranges));
    const newBody = tokens(newFile, newText).filter(outside(after.ranges));
    const expected = [];
    for (let i = 0; i < oldBody.length; i++) {
      const [a, b, c] = [oldBody[i], oldBody[i + 1], oldBody[i + 2]];
      if (a.text === 'window' && b?.text === '.' && c?.text === 'electronAPI') {
        expected.push('ipc', '(', ')');
        i += 2;
      } else expected.push(a.text);
    }
    const at = newBody.findIndex((t, i) => t.text !== expected[i]);
    if (at !== -1 || newBody.length !== expected.length) {
      const pos = at === -1 ? newText.length : newBody[at].start;
      const line = lineOf(newText, pos);
      problems.push(`${newFile}:${line}: not an ipc() rewrite: ${lineText(newText, line)}`);
      continue;
    }

    // Imports: the same, but for `ipc` added to a platform import or a new one of its own.
    const hadIpc = before.list.some((d) => d.platform && d.named?.includes('ipc'));
    const stripped = hadIpc
      ? after.list
      : after.list
          .map((d) =>
            d.platform && d.named?.includes('ipc')
              ? { ...d, named: d.named.filter((n) => n !== 'ipc') }
              : d,
          )
          .filter((d) => !(d.platform && d.head === '' && d.named?.length === 0));
    const was = before.list.map(key);
    const is = stripped.map(key);
    if (was.length !== is.length || was.some((k, i) => k !== is[i])) {
      problems.push(`${newFile}: imports changed beyond adding ipc from the platform index`);
    }
  }
  report(base, head, problems, `window.electronAPI → ipc() in ${changes.length} file(s)`);
}

function main() {
  const args = process.argv.slice(2);
  const ipcMode = args[0] === '--ipc';
  const arg = ipcMode ? args[1] : args[0];
  if (!arg) {
    console.error('usage: node scripts/refactor/assert-mechanical.mjs [--ipc] <base>..<head>');
    process.exit(2);
  }
  const [base, head] = range(arg);
  if (ipcMode) return assertIpc(base, head);
  const problems = [];
  const changes = changesIn(base, head);
  const renamed = new Map(
    changes.filter((c) => c.status.startsWith('R')).map((c) => [c.oldFile, c.newFile]),
  );
  const atBase = treeAt(base);
  const atHead = treeAt(head);
  const inBase = (rel) => atBase.has(rel);
  const inHead = (rel) => atHead.has(rel);
  // Deleted barrels: what imported one is checked by its bindings, below.
  const gone = new Set();
  for (const { status, oldFile } of changes) {
    if (status !== 'D') continue;
    if (SURFACE.test(oldFile) && isBarrel(oldFile, show(base, oldFile))) gone.add(oldFile);
    else problems.push(`${oldFile}: deleted, not moved`);
  }
  const namesGone = (file, specifiers) =>
    specifiers.some(
      (s) => s.kind === 'static' && gone.has(resolveSpecifier(file, s.value, inBase)),
    );

  for (const { status, oldFile, newFile } of changes) {
    if (MAPS.test(newFile) || status === 'D') continue;
    if (!CODE.test(newFile)) {
      problems.push(`${newFile}: not a code file`);
      continue;
    }
    const newText = show(head, newFile);
    if (status === 'A') {
      if (!SURFACE.test(newFile) || !isBarrel(newFile, newText)) {
        problems.push(`${newFile}: added, and not an index.ts or views.ts of re-exports`);
      }
      continue;
    }
    const oldText = show(base, oldFile);
    let before = findSpecifiers(oldFile, oldText);
    let after = findSpecifiers(newFile, newText);
    if (namesGone(oldFile, before) || firstDifference(oldFile, oldText, newFile, newText)) {
      // Not the same tokens, or an import of a deleted barrel: the import
      // declarations may have been split or re-routed. Then the rest of the
      // file pairs up as below.
      const diff = importLevelDifference(
        base,
        head,
        oldFile,
        oldText,
        newFile,
        newText,
        inBase,
        inHead,
        renamed,
      );
      if (diff) {
        problems.push(`${newFile}:${diff.line}: not an import change: ${diff.text}`);
        continue;
      }
      before = before.filter((s) => s.kind !== 'static');
      after = after.filter((s) => s.kind !== 'static');
    }
    // Same tokens, so the specifiers pair up in order. Each must still name the
    // same module: the one it named at <base>, at its <head> path, or a barrel
    // (index.ts or views.ts) that re-exports it.
    after.forEach((s, k) => {
      const was = before[k];
      const at = `${newFile}:${lineOf(newText, s.start)}`;
      if (!isLocal(was.value) && !isLocal(s.value)) {
        if (was.value !== s.value) problems.push(`${at}: '${was.value}' became '${s.value}'`);
        return;
      }
      const oldTarget = isLocal(was.value) ? resolveSpecifier(oldFile, was.value, inBase) : null;
      const expected = oldTarget ? (renamed.get(oldTarget) ?? oldTarget) : null;
      const actual = isLocal(s.value) ? resolveSpecifier(newFile, s.value, inHead) : null;
      if (!expected) {
        if (was.value !== s.value)
          problems.push(`${at}: '${was.value}' (no file) became '${s.value}'`);
        return;
      }
      const ok =
        actual === expected ||
        (actual !== null &&
          SURFACE.test(actual) &&
          s.kind === 'static' &&
          reexported(actual, show(head, actual), inHead).includes(expected));
      if (!ok) {
        problems.push(
          `${at}: '${s.value}' names ${actual ?? 'no file'}, but '${was.value}' named ${oldTarget}${expected !== oldTarget ? ` (now ${expected})` : ''}`,
        );
      }
    });
  }

  // Every mock in a test at <head> names a file that exists at <head>, and
  // no specifier anywhere names a deleted barrel.
  for (const file of [...atHead].filter(
    (f) => (gone.size || TEST.test(f)) && CODE.test(f) && f.startsWith('src/'),
  )) {
    const text = show(head, file);
    for (const s of findSpecifiers(file, text)) {
      if (!isLocal(s.value) || resolveSpecifier(file, s.value, inHead)) continue;
      const line = lineOf(text, s.start);
      if (s.kind === 'mock' && TEST.test(file)) {
        problems.push(`${file}:${line}: ${lineText(text, line)} names no file`);
      } else if (gone.has(resolveSpecifier(file, s.value, inBase))) {
        problems.push(`${file}:${line}: '${s.value}' names a deleted barrel`);
      }
    }
  }

  report(base, head, problems, changes.length ? 'moves and import rewrites only' : 'no changes');
}

main();
