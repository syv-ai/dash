// Module specifiers in a source file, and how they resolve. Shared by the move
// codemod (move.mjs) and its checker (assert-mechanical.mjs), so both agree on
// what an import is; and the ipc codemod (ipc.mjs) and its --ipc check, so
// both agree on what binds `ipc`. Dev-time only; deleted with scripts/refactor/ in P11.

import ts from 'typescript';
import { posix } from 'node:path';

/** Aliases as every config spells them (CLAUDE.md, Path aliases). */
export const ALIASES = {
  '@main/': 'src/main/',
  '@renderer/': 'src/renderer/',
  '@shared/': 'src/shared/',
};

const MOCKS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock']);

const isLiteral = (node) =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));

export const scriptKind = (file) =>
  /\.tsx$/.test(file)
    ? ts.ScriptKind.TSX
    : /\.[cm]?jsx?$/.test(file)
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS;

export const parse = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));

/**
 * Every module specifier in `text`: `{ start, end, value, kind, node, decl }`,
 * where start/end bound the literal's text without its quotes, kind is
 * `static` (import/export … from), `dynamic` (import()), `require`, `type`
 * (`import('x')` in a type) or `mock` (the vi.mock family), and `decl` is the
 * import/export declaration of a static one.
 */
export function findSpecifiers(file, text) {
  const out = [];
  const add = (literal, kind, decl = null) => {
    const start = literal.getStart() + 1;
    out.push({ start, end: literal.getEnd() - 1, value: literal.text, kind, node: literal, decl });
  };
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      isLiteral(node.moduleSpecifier)
    ) {
      add(node.moduleSpecifier, 'static', node);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      if (isLiteral(node.moduleReference.expression))
        add(node.moduleReference.expression, 'require');
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      isLiteral(node.argument.literal)
    ) {
      add(node.argument.literal, 'type');
    } else if (ts.isCallExpression(node) && isLiteral(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], 'dynamic');
      else if (ts.isIdentifier(callee) && callee.text === 'require')
        add(node.arguments[0], 'require');
      else if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'vi' &&
        MOCKS.has(callee.name.text)
      ) {
        add(node.arguments[0], 'mock');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file, text));
  return out;
}

const CANDIDATES = [
  '',
  '.ts',
  '.tsx',
  '.d.ts',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '/index.ts',
  '/index.tsx',
];

/** Whether a specifier names a file in the repo (relative or aliased), not a package. */
export const isLocal = (spec) =>
  spec.startsWith('.') || Object.keys(ALIASES).some((a) => spec.startsWith(a));

/**
 * The repo-relative file a specifier in `fromRel` names, or null for a package
 * or a path with no file. `exists(rel)` answers for the tree being read.
 */
export function resolveSpecifier(fromRel, spec, exists) {
  let base;
  if (spec.startsWith('.')) base = posix.join(posix.dirname(fromRel), spec);
  else {
    const alias = Object.keys(ALIASES).find((a) => spec.startsWith(a));
    if (!alias) return null;
    base = ALIASES[alias] + spec.slice(alias.length);
  }
  base = posix.normalize(base);
  // ESM-style `./x.js` naming `x.ts`.
  const stripped = base.replace(/\.[cm]?js$/, '');
  for (const stem of stripped === base ? [base] : [base, stripped]) {
    for (const ext of CANDIDATES) if (exists(stem + ext)) return stem + ext;
  }
  return null;
}

/**
 * The name `radix-ui` exports an old `@radix-ui/react-*` package under
 * (`@radix-ui/react-context-menu` → `ContextMenu`), or null for any other
 * specifier (UI plan U-D6).
 */
export function radixName(spec) {
  const m = /^@radix-ui\/react-([a-z][a-z-]*)$/.exec(spec);
  return m ? m[1].replace(/(^|-)([a-z])/g, (_, __, c) => c.toUpperCase()) : null;
}

/**
 * `text` with its named imports of one specifier merged into the first such
 * declaration (value and `import type` kept apart, as no-duplicate-imports
 * allows): what two rewrites to one barrel leave. Null when nothing merges.
 */
export function mergeImports(file, text) {
  const groups = new Map();
  for (const d of parse(file, text).statements) {
    const clause = d.importClause;
    if (!ts.isImportDeclaration(d) || !clause || clause.name) continue;
    if (!clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue;
    const key = `${clause.isTypeOnly ? 'type ' : ''}${d.moduleSpecifier.text}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const edits = [];
  for (const decls of groups.values()) {
    if (decls.length < 2) continue;
    const [first, ...rest] = decls;
    const elements = decls.flatMap((d) =>
      d.importClause.namedBindings.elements.map((e) => e.getText()),
    );
    const type = first.importClause.isTypeOnly ? 'type ' : '';
    edits.push([
      first.getStart(),
      first.getEnd(),
      `import ${type}{ ${elements.join(', ')} } from '${first.moduleSpecifier.text}';`,
    ]);
    for (const d of rest) {
      const end = text[d.getEnd()] === '\n' ? d.getEnd() + 1 : d.getEnd();
      edits.push([d.getStart(), end, '']);
    }
  }
  if (!edits.length) return null;
  let out = text;
  for (const [a, b, value] of edits.sort((x, y) => y[0] - x[0]))
    out = out.slice(0, a) + value + out.slice(b);
  return out;
}

/**
 * A named import declaration as one declaration per home its names now come
 * from: `homeOf(name, isType)` gives `{ spec, name }` for an imported name that
 * moves (the specifier it now comes through and its name there), or null for
 * one that stays on the declaration's own specifier. Names keep their order,
 * homes the order of their first name (the kept ones first); `import type` and
 * an inline `type` stay as written, and so does a local alias. Null when no
 * name moves.
 */
export function splitImport(decl, homeOf) {
  const clause = decl.importClause;
  const named = clause?.namedBindings;
  if (!named || !ts.isNamedImports(named)) return null;
  const spec = decl.moduleSpecifier.text;
  const groups = new Map([[spec, []]]);
  let moved = false;
  for (const e of named.elements) {
    const home = homeOf((e.propertyName ?? e.name).text, clause.isTypeOnly || e.isTypeOnly);
    if (!home) {
      groups.get(spec).push(e.getText());
      continue;
    }
    moved = true;
    const local = e.name.text;
    const text = `${e.isTypeOnly ? 'type ' : ''}${home.name === local ? local : `${home.name} as ${local}`}`;
    groups.set(home.spec, [...(groups.get(home.spec) ?? []), text]);
  }
  if (!moved) return null;
  const type = clause.isTypeOnly ? 'type ' : '';
  return [...groups]
    .filter(([, names]) => names.length)
    .map(([from, names]) => `import ${type}{ ${names.join(', ')} } from '${from}';`)
    .join('\n');
}

/** The renderer's platform index, which exports `ipc` (8.8). */
export const PLATFORM_INDEX = 'src/renderer/platform/index.ts';

/** The file's value (not `import type`) import whose specifier names the platform index. */
export function platformImport(file, source, exists) {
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
export function bindsIpcElsewhere(source, platform) {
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
        ts.isBindingElement(node) ||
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
