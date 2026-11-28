// Proves a commit range is a mechanical move (D12): what move.mjs does and
// nothing else, so a reviewer can trust a large diff.
//
//   node scripts/refactor/assert-mechanical.mjs <base>..<head>   (or <base>, meaning <base>..HEAD)
//
// Passes when every changed code file, renamed or not, has the same tokens on
// both sides once module specifiers are masked (so a rewritten import, or one
// that prettier re-wrapped, passes; any other change fails), every added file
// is an index.ts of `export … from` lines, nothing was deleted outright, and
// the only other files touched are move maps (scripts/refactor/maps/).
// It also checks that every vi.mock-family specifier in a test at <head>
// names a real file: a missed mock string fails no test, the real module just
// loads in its place.
// Dev-time only; deleted with scripts/refactor/ in P11.

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { findSpecifiers, isLocal, parse, resolveSpecifier } from './specifiers.mjs';

const CODE = /\.[cm]?[jt]sx?$/;
const MAPS = /^scripts\/refactor\/maps\//;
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
export function firstDifference(oldFile, oldText, newFile, newText) {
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

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('usage: node scripts/refactor/assert-mechanical.mjs <base>..<head>');
    process.exit(2);
  }
  const [base, head] = range(arg);
  const problems = [];
  const changes = git('diff', '--name-status', '-M', '-z', base, head).split('\0').filter(Boolean);
  for (let i = 0; i < changes.length; ) {
    const status = changes[i++];
    const oldFile = changes[i++];
    const newFile = status.startsWith('R') || status.startsWith('C') ? changes[i++] : oldFile;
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
      if (!/(^|\/)index\.ts$/.test(newFile) || !isBarrel(newFile, newText)) {
        problems.push(`${newFile}: added, and not an index.ts of re-exports`);
      }
      continue;
    }
    const diff = firstDifference(oldFile, show(base, oldFile), newFile, newText);
    if (diff) problems.push(`${newFile}:${diff.line}: not an import change: ${diff.text}`);
  }

  // Every mock in a test at <head> names a file that exists at <head>.
  const files = new Set(git('ls-tree', '-r', '--name-only', head).split('\n').filter(Boolean));
  for (const file of [...files].filter(
    (f) => TEST.test(f) && CODE.test(f) && f.startsWith('src/'),
  )) {
    const text = show(head, file);
    for (const s of findSpecifiers(file, text)) {
      if (s.kind !== 'mock' || !isLocal(s.value)) continue;
      if (!resolveSpecifier(file, s.value, (rel) => files.has(rel))) {
        problems.push(
          `${file}:${lineOf(text, s.start)}: ${lineText(text, lineOf(text, s.start))} names no file`,
        );
      }
    }
  }

  if (problems.length) {
    console.error(`assert-mechanical: ${base}..${head} is not mechanical:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(
    `assert-mechanical: ${base}..${head} is mechanical (${changes.length ? 'moves and import rewrites only' : 'no changes'}).`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
