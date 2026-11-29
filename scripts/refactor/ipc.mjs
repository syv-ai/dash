// The ipc codemod (8.8): `window.electronAPI` → `ipc()` in the files given,
// with `ipc` imported from the platform index.
//
//   node scripts/refactor/ipc.mjs <file|dir>... [--dry]
//
// - Every `window.electronAPI` read becomes `ipc()`: a call's callee
//   (`window.electronAPI.x(` → `ipc().x(`) and a bare read (`const api =
//   window.electronAPI` → `const api = ipc()`) alike. `ipc()` returns
//   `window.electronAPI` at call time, so a call keeps its receiver and a
//   test's mock is still what runs.
// - `ipc` joins the file's value import from the platform index if it has
//   one, or a new `import { ipc } from '@renderer/platform'` goes after the
//   last import.
// - It refuses a write to `window.electronAPI`, `typeof`/`delete` of it, and a
//   file that already binds `ipc` to something else. Tests and platform/ itself
//   are skipped. Changed files are re-wrapped by prettier.
//
// Only the callee and the import change, which
// `assert-mechanical.mjs --ipc <range>` then proves.
// Dev-time only; deleted with scripts/refactor/ in P11.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import prettier from 'prettier';
import ts from 'typescript';
import { parse, resolveSpecifier } from './specifiers.mjs';

const PLATFORM_INDEX = 'src/renderer/platform/index.ts';
const CODE = /\.[jt]sx?$/;
const SKIP = /(^|\/)__tests__\/|\.test\.[jt]sx?$|^src\/renderer\/platform\//;
const isFile = (rel) => existsSync(rel) && statSync(rel).isFile();

/** `window.electronAPI`, as a node. */
const isBridge = (node) =>
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === 'window' &&
  node.name.text === 'electronAPI';

/** The file's value (not `import type`) import whose specifier names the platform index. */
function platformImport(file, source, exists) {
  return source.statements.find(
    (s) =>
      ts.isImportDeclaration(s) &&
      !s.importClause?.isTypeOnly &&
      s.importClause?.namedBindings &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      resolveSpecifier(file, s.moduleSpecifier.text, exists) === PLATFORM_INDEX,
  );
}

/** Whether an identifier `ipc` is declared in the file other than as the platform import. */
function bindsIpcElsewhere(source, platform) {
  let found = false;
  const visit = (node) => {
    const name = node.name;
    if (
      name &&
      ts.isIdentifier(name) &&
      name.text === 'ipc' &&
      (ts.isVariableDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isClassDeclaration(node) ||
        ts.isImportSpecifier(node) ||
        ts.isImportClause(node) ||
        ts.isNamespaceImport(node)) &&
      !(ts.isImportSpecifier(node) && platform && node.parent.parent.parent === platform)
    ) {
      found = true;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The rewritten text, or null when the file names no `window.electronAPI`. */
function rewrite(file, text, exists) {
  const source = parse(file, text);
  const sites = [];
  const visit = (node) => {
    if (isBridge(node)) {
      const parent = node.parent;
      if (
        ts.isBinaryExpression(parent) &&
        parent.left === node &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) {
        throw new Error(`${file}: writes window.electronAPI; do it by hand`);
      }
      if (ts.isTypeOfExpression(parent) || ts.isDeleteExpression(parent)) {
        throw new Error(`${file}: ${parent.getText()}; do it by hand`);
      }
      sites.push(node);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!sites.length) return null;

  const platform = platformImport(file, source, exists);
  if (bindsIpcElsewhere(source, platform)) {
    throw new Error(`${file}: already binds \`ipc\` to something else`);
  }
  const edits = sites.map((n) => ({ start: n.getStart(), end: n.getEnd(), text: 'ipc()' }));
  if (platform) {
    const named = platform.importClause.namedBindings;
    if (!named.elements.some((e) => !e.propertyName && e.name.text === 'ipc')) {
      const last = named.elements[named.elements.length - 1];
      edits.push(
        last
          ? { start: last.getEnd(), end: last.getEnd(), text: ', ipc' }
          : { start: named.getStart() + 1, end: named.getStart() + 1, text: ' ipc ' },
      );
    }
  } else {
    const imports = source.statements.filter(ts.isImportDeclaration);
    const at = imports.length ? imports[imports.length - 1].getEnd() : 0;
    const line = "import { ipc } from '@renderer/platform';";
    edits.push({ start: at, end: at, text: imports.length ? `\n${line}` : `${line}\n` });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return { text: out, sites: sites.length };
}

/** The code files under the given paths, minus tests and platform/. */
function collect(paths) {
  const out = [];
  const walk = (rel) => {
    if (statSync(rel).isDirectory()) {
      for (const name of readdirSync(rel).sort()) walk(posix.join(rel, name));
    } else if (CODE.test(rel) && !rel.endsWith('.d.ts') && !SKIP.test(rel)) out.push(rel);
  };
  for (const p of paths) walk(posix.normalize(p));
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const paths = args.filter((a) => a !== '--dry');
  if (!paths.length) {
    console.error('usage: node scripts/refactor/ipc.mjs <file|dir>... [--dry]');
    process.exit(2);
  }
  const changed = [];
  let total = 0;
  for (const file of collect(paths)) {
    let result;
    try {
      result = rewrite(file, readFileSync(file, 'utf8'), isFile);
    } catch (error) {
      console.error(`ipc: ${error.message}`);
      process.exit(1);
    }
    if (!result) continue;
    total += result.sites;
    changed.push(file);
    console.log(`${file}: ${result.sites}`);
    if (!dry) {
      const options = { ...(await prettier.resolveConfig(file)), filepath: file };
      writeFileSync(file, await prettier.format(result.text, options));
    }
  }
  console.log(`ipc: ${total} site(s) in ${changed.length} file(s)${dry ? ' (dry run)' : ''}.`);
}

await main();
