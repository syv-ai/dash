// Proves a commit range is a mechanical move (D12): what move.mjs does and
// nothing else, so a reviewer can trust a large diff.
//
//   node scripts/refactor/assert-mechanical.mjs <base>..<head>   (or <base>, meaning <base>..HEAD)
//
// Passes when every changed code file, renamed or not, has the same tokens on
// both sides once module specifiers are masked (so a rewritten import, or one
// that prettier re-wrapped, passes; any other change fails), every specifier
// still names the module it named at <base> (at its new path, or through a
// barrel that re-exports it; imports and the vi.mock family alike), every added file
// is an index.ts or views.ts (a feature's two surfaces, D15) of `export … from` lines, nothing was deleted outright, and
// the only other files touched are move maps (scripts/refactor/maps/).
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
  resolveSpecifier,
} from './specifiers.mjs';

const CODE = /\.[cm]?[jt]sx?$/;
const MAPS = /^scripts\/refactor\/maps\//;
const SURFACE = /(^|\/)(index|views|browser)\.ts$/;
const TEST = /(^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const show = (rev, file) => git('show', `${rev}:${file}`);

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

/** An index.ts that only re-exports. */
function isBarrel(file, text) {
  const source = parse(file, text);
  return source.statements.every((s) => ts.isExportDeclaration(s) && s.moduleSpecifier);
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

  for (const { status, oldFile, newFile } of changes) {
    if (MAPS.test(newFile)) continue;
    if (status === 'D') {
      problems.push(`${oldFile}: deleted, not moved`);
      continue;
    }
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
    const diff = firstDifference(oldFile, oldText, newFile, newText);
    if (diff) {
      problems.push(`${newFile}:${diff.line}: not an import change: ${diff.text}`);
      continue;
    }
    // Same tokens, so the specifiers pair up in order. Each must still name the
    // same module: the one it named at <base>, at its <head> path, or a barrel
    // (index.ts or views.ts) that re-exports it.
    const before = findSpecifiers(oldFile, oldText);
    const after = findSpecifiers(newFile, newText);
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

  // Every mock in a test at <head> names a file that exists at <head>.
  for (const file of [...atHead].filter(
    (f) => TEST.test(f) && CODE.test(f) && f.startsWith('src/'),
  )) {
    const text = show(head, file);
    for (const s of findSpecifiers(file, text)) {
      if (s.kind !== 'mock' || !isLocal(s.value)) continue;
      if (!resolveSpecifier(file, s.value, inHead)) {
        problems.push(
          `${file}:${lineOf(text, s.start)}: ${lineText(text, lineOf(text, s.start))} names no file`,
        );
      }
    }
  }

  report(base, head, problems, changes.length ? 'moves and import rewrites only' : 'no changes');
}

main();
